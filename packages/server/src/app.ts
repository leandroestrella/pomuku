/**
 * The app factory: given an app's schema, a hono app with sign-in, access
 * tokens, the users allowlist, the history log and rest routes for every
 * table, under `/api/v1`. An app adds its own endpoints through `routes`.
 *
 * The web apps are served from another origin, so nothing here uses cookies:
 * a person or a machine sends `authorization: bearer <token>` with each request.
 */
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { evaluateUser, googleVerifier, type TokenVerifier } from './auth/google.js'
import { randomSecret, sameString, sha256 } from './auth/secrets.js'
import { d1 } from './db/d1.js'
import { counting, type Database, type DatabaseUse, type Statement } from './db/types.js'
import { ApiError, store, type Change, type Store, type Writer } from './rows.js'
import { randomId, type Access, type Schema, type Table } from './schema.js'
import { googleSheets, type AccessToken, type Sheets } from './sheet/google.js'
import type { Cell } from './sheet/cells.js'
import { createSync, readTab } from './sheet/sync.js'

export interface Env {
  DB?: D1Database
  /** The google sign-in client id the web app uses; tokens minted for any other are refused. */
  GOOGLE_CLIENT_ID?: string
  /** The web app's origins, comma-separated, allowed to call the api from a browser. */
  ALLOWED_ORIGINS?: string
  /** Emails that are always admins, comma-separated, so a bad edit of the users table can't lock everyone out. */
  ADMIN_EMAILS?: string
  /** The id of the google sheet kept in sync, from its address. Without it, nothing is synced. */
  SHEET_ID?: string
  /** The service account's key file, as json. The sheet has to be shared with its email. */
  GOOGLE_SERVICE_ACCOUNT?: string
  /** What the sheet's "sync now" script sends to be let in. */
  SYNC_SECRET?: string
}

export type Actor =
  | { kind: 'person'; email: string; name: string; language: string; role: 'member' | 'admin' }
  | { kind: 'token'; id: string; name: string; scope: 'read' | 'write' }

interface Variables {
  db: Database & { use: DatabaseUse }
  actor: Actor | null
  changes: Change[]
}

export type AppEnv<E extends Env = Env> = { Bindings: E; Variables: Variables }
export type AppContext<E extends Env = Env> = Context<AppEnv<E>>
// what the helpers take: a request of any app, whatever its own bindings
type AnyContext = Context<AppEnv<any>>

export interface Tools<S extends Schema> {
  /** Reads and writes of one of the schema's tables, as whoever is making the request. */
  store: <K extends keyof S['tables'] & string>(c: AnyContext, table: K) => Store<S['tables'][K]>
  /** One of the schema's tabs kept whole, as the last pull found it: rows of cells, the header row first. */
  tab: (c: AnyContext, name: string) => Promise<Cell[][]>
  /** Refuses the request (401 or 403) unless whoever is making it may read or write at this level. */
  allow: (c: AnyContext, level: Access, action: 'read' | 'write') => void
  /** Runs work once the answer has gone out, so nobody waits on it. */
  defer: (c: AnyContext, work: () => Promise<unknown>) => void
}

export interface AfterWrite<E extends Env = Env> {
  env: E
  db: Database
  changes: Change[]
}

export interface AppOptions<S extends Schema, E extends Env = Env> {
  /** The app's name, as the health check reports it. */
  name: string
  version?: string
  schema: S
  /** The database for a request; d1 from the `DB` binding when left out. */
  database?: (env: E) => Database
  /** The app's own endpoints, added under `/api/v1`. */
  routes?: (api: Hono<AppEnv<E>>, tools: Tools<S>) => void
  /** Runs after the answer of any request that changed rows: the hook the sheet push uses. */
  afterWrite?: (event: AfterWrite<E>) => Promise<unknown>
  /** Who may read the history log. */
  historyAccess?: Exclude<Access, 'public'>
  /** How long a sign-in lasts. */
  sessionDays?: number
  verifyGoogleToken?: TokenVerifier
  /** The sheet to keep in sync; google's, from the settings, when left out. Null for none. */
  sheets?: (env: E) => Sheets | null
  /** How old the last look at the sheet has to be before a visit takes another. */
  visitMinutes?: number
  /** The most rows a push sends, and the most changed rows a pull applies, in one run. */
  syncBatch?: number
  /** The most rows of a tab a pull compares in one run; a larger tab is looked at a part per run. 100 when left out. */
  syncPullRows?: number
  now?: () => Date
}

const SESSION_PREFIX = 'pms_'
const TOKEN_PREFIX = 'pmt_'

const emails = (list: string | undefined) =>
  (list ?? '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean)

async function body(c: AnyContext): Promise<Record<string, unknown>> {
  let parsed: unknown
  try {
    parsed = await c.req.json()
  } catch {
    throw new ApiError(400, 'the request body must be json')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ApiError(400, 'the request body must be a json object')
  return parsed as Record<string, unknown>
}

function revOf(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const rev = Number(value)
  if (!Number.isInteger(rev)) throw new ApiError(400, 'rev must be a whole number')
  return rev
}

export function createApp<S extends Schema, E extends Env = Env>(options: AppOptions<S, E>) {
  const { schema } = options
  const now = options.now ?? (() => new Date())
  const verify = options.verifyGoogleToken ?? googleVerifier()
  const sessionMs = (options.sessionDays ?? 30) * 24 * 60 * 60 * 1000
  const database = options.database ?? ((env: E) => {
    if (!env.DB) throw new ApiError(503, 'the worker has no DB binding')
    return d1(env.DB)
  })

  const sync = createSync({ schema, now, visitMinutes: options.visitMinutes, batch: options.syncBatch, pullRows: options.syncPullRows })
  // one client per worker, so that its access token is kept between requests
  let google: { id: string; sheets: Sheets } | null = null
  const sheetsOf = (env: E): Sheets | null => {
    if (options.sheets) return options.sheets(env)
    if (!env.SHEET_ID || !env.GOOGLE_SERVICE_ACCOUNT) return null
    if (google?.id !== env.SHEET_ID) {
      const db = database(env)
      google = {
        id: env.SHEET_ID,
        sheets: googleSheets({
          spreadsheetId: env.SHEET_ID,
          account: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT),
          // kept in the database too: a worker rarely lives the hour a token lasts
          cache: {
            get: async () => {
              const kept = (await db.query<{ value: string }>("SELECT value FROM sync_state WHERE key = 'google-token'")).rows[0]
              return kept ? (JSON.parse(kept.value) as AccessToken) : null
            },
            set: async (token) => {
              await db.query(
                "INSERT INTO sync_state (key, value) VALUES ('google-token', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                [JSON.stringify(token)],
              )
            },
          },
        }),
      }
    }
    return google.sheets
  }

  const defer: Tools<S>['defer'] = (c, work) => {
    const running = work().catch((error) => console.error('work after the answer failed:', error))
    // on workers the request's context keeps the worker alive until it's done;
    // on node the promise simply runs on
    try {
      c.executionCtx.waitUntil(running)
    } catch {
      // no execution context on this host
    }
  }

  const allow: Tools<S>['allow'] = (c, level, action) => {
    if (level === 'public' && action === 'read') return
    const actor = c.var.actor
    if (!actor) throw new ApiError(401, 'sign in first')
    if (actor.kind === 'token') {
      if (level === 'admin') throw new ApiError(403, 'only a signed-in admin can do this')
      if (action === 'write' && actor.scope !== 'write') throw new ApiError(403, 'this access token can only read')
      return
    }
    if (level === 'admin' && actor.role !== 'admin') throw new ApiError(403, 'only an admin can do this')
  }

  const writerOf = (actor: Actor | null): Writer | null => (actor ? { name: actor.name, kind: actor.kind } : null)
  const storeOf = <T extends Table>(c: AnyContext, table: T) =>
    store({ db: c.var.db, writer: writerOf(c.var.actor), now, changes: c.var.changes }, table)

  const tools: Tools<S> = {
    store: (c, name) => storeOf(c, schema.tables[name] as S['tables'][typeof name]),
    tab: (c, name) => readTab(c.var.db, name),
    allow,
    defer,
  }

  const api = new Hono<AppEnv<E>>()

  api.use('*', (c, next) =>
    cors({
      origin: origins(c.env.ALLOWED_ORIGINS),
      allowHeaders: ['authorization', 'content-type', 'x-request-id'],
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
      exposeHeaders: ['server-timing'],
      // a browser asks permission before each kind of request; let it remember
      // the answer for a day, since every one of those asks counts as a request
      maxAge: 86400,
    })(c, next),
  )

  // open, and answered without touching the database
  api.get('/health', (c) => c.json({ ok: true, app: options.name, version: options.version ?? null }))

  api.use('*', async (c, next) => {
    const started = Date.now()
    const db = counting(database(c.env))
    c.set('db', db)
    c.set('changes', [])
    c.set('actor', await actorOf(c, db))
    await next()
    const { use } = db
    c.res.headers.set(
      'server-timing',
      `app;dur=${Date.now() - started}, db;dur=${Math.round(use.durationMs * 100) / 100};desc="read=${use.rowsRead} written=${use.rowsWritten} statements=${use.statements}"`,
    )
    const changes = c.var.changes
    if (changes.length && c.res.ok) {
      // the sheet hears of a save once the answer has gone out
      const sheets = sheetsOf(c.env)
      if (sheets) defer(c, () => sync.push(database(c.env), sheets))
      const afterWrite = options.afterWrite
      if (afterWrite) defer(c, () => afterWrite({ env: c.env, db: database(c.env), changes }))
    }
  })

  /** Who a request's bearer token belongs to. No token is nobody; a token that doesn't work is refused. */
  async function actorOf(c: AnyContext, db: Database): Promise<Actor | null> {
    const header = c.req.header('authorization') ?? ''
    const bearer = /^bearer\s+(.+)$/i.exec(header)?.[1]?.trim()
    if (!bearer) return null
    const admins = emails(c.env.ADMIN_EMAILS)

    if (bearer.startsWith(SESSION_PREFIX)) {
      const result = await db.query<{ email: string; expires_at: string; name: string | null; language: string | null; role: string | null }>(
        `SELECT s.email, s.expires_at, u.name, u.language, u.role
         FROM sessions s JOIN users u ON u.id = s.email WHERE s.token_hash = ?`,
        [await sha256(bearer)],
      )
      const session = result.rows[0]
      if (!session || session.expires_at <= now().toISOString()) throw new ApiError(401, 'your sign-in has ended; sign in again')
      return {
        kind: 'person',
        email: session.email,
        name: session.name || session.email.split('@')[0]!,
        language: session.language ?? '',
        role: session.role === 'admin' || admins.includes(session.email) ? 'admin' : 'member',
      }
    }

    if (bearer.startsWith(TOKEN_PREFIX)) {
      // `pmt_<id>_<secret>`: the id finds the row, the secret proves it
      const rest = bearer.slice(TOKEN_PREFIX.length)
      const id = rest.slice(0, rest.indexOf('_'))
      const secret = rest.slice(rest.indexOf('_') + 1)
      const result = id && secret
        ? await db.query<{ name: string; secret_hash: string; scope: string; last_used_on: string | null; revoked_at: string | null }>(
            'SELECT name, secret_hash, scope, last_used_on, revoked_at FROM tokens WHERE id = ?',
            [id],
          )
        : null
      const token = result?.rows[0]
      if (!token || token.revoked_at || !sameString(token.secret_hash, await sha256(secret))) {
        throw new ApiError(401, 'this access token is not valid')
      }
      // noted once a day, so that using a token doesn't cost a write per request
      const today = now().toISOString().slice(0, 10)
      if (token.last_used_on !== today) {
        defer(c, () => database(c.env as E).query('UPDATE tokens SET last_used_on = ? WHERE id = ?', [today, id]))
      }
      return { kind: 'token', id, name: token.name, scope: token.scope === 'write' ? 'write' : 'read' }
    }

    throw new ApiError(401, 'this is not a pomuku token')
  }

  // --- sign-in --------------------------------------------------------------

  const publicUser = (actor: Extract<Actor, { kind: 'person' }>) => ({ name: actor.name, language: actor.language, role: actor.role })

  /** Trades a google id token for a session token. */
  api.post('/session', async (c) => {
    const { credential } = await body(c)
    const db = c.var.db
    const claims = typeof credential === 'string' ? await verify(credential) : null
    const email = String(claims?.email ?? '').trim().toLowerCase()
    const admins = emails(c.env.ADMIN_EMAILS)

    let user = email ? (await db.query<{ name: string | null; language: string | null; role: string | null }>(
      'SELECT name, language, role FROM users WHERE id = ?', [email])).rows[0] ?? null : null
    const listedAdmin = admins.includes(email)
    if (listedAdmin) user = { name: user?.name ?? claims?.name ?? null, language: user?.language ?? null, role: 'admin' }

    const decision = evaluateUser(claims, c.env.GOOGLE_CLIENT_ID, () => user, Math.floor(now().getTime() / 1000))
    if (!decision.authorized) {
      const status = decision.reason === 'not on the allowlist' ? 403 : decision.reason.startsWith('server') ? 503 : 401
      throw new ApiError(status, decision.reason)
    }

    const token = SESSION_PREFIX + randomSecret()
    const at = now()
    const expiresAt = new Date(at.getTime() + sessionMs).toISOString()
    const statements: Statement[] = [
      { sql: 'DELETE FROM sessions WHERE email = ? AND expires_at <= ?', params: [email, at.toISOString()] },
      {
        sql: 'INSERT INTO sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)',
        params: [await sha256(token), email, at.toISOString(), expiresAt],
      },
    ]
    // an admin named in the worker's settings gets their users row on first sign-in
    if (listedAdmin) {
      statements.unshift(
        {
          sql: 'INSERT INTO users (id, name, role, rev, updated_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT (id) DO NOTHING',
          params: [email, decision.name, 'admin', at.toISOString()],
        },
        // and, the first time, a place in the queue for the sheet
        { sql: "INSERT INTO outbox (entity, entity_id, op, at) SELECT 'users', ?, 'upsert', ? WHERE changes() > 0", params: [email, at.toISOString()] },
      )
    }
    await db.batch(statements)
    return c.json({ ok: true, token, expiresAt, user: { name: decision.name, language: decision.language, role: decision.role } }, 201)
  })

  api.get('/session', (c) => {
    const actor = c.var.actor
    if (!actor) throw new ApiError(401, 'sign in first')
    if (actor.kind === 'token') return c.json({ ok: true, token: { name: actor.name, scope: actor.scope } })
    return c.json({ ok: true, user: publicUser(actor) })
  })

  /** Changes what someone may change about themselves: the language the app opens in. */
  api.patch('/session', async (c) => {
    const actor = c.var.actor
    if (actor?.kind !== 'person') throw new ApiError(401, 'sign in first')
    const { language } = await body(c)
    if (language !== null && typeof language !== 'string') throw new ApiError(422, 'language must be text')
    const row = (await storeOf(c, schema.users).update(actor.email, { language })) as Record<string, unknown>
    return c.json({ ok: true, user: { name: row.name || actor.name, language: row.language ?? '', role: actor.role } })
  })

  api.delete('/session', async (c) => {
    const bearer = /^bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1]?.trim()
    if (c.var.actor?.kind !== 'person' || !bearer) throw new ApiError(401, 'sign in first')
    await c.var.db.query('DELETE FROM sessions WHERE token_hash = ?', [await sha256(bearer)])
    return c.json({ ok: true })
  })

  // --- access tokens --------------------------------------------------------

  const TOKEN_FIELDS = 'id, name, scope, created_at AS createdAt, created_by AS createdBy, last_used_on AS lastUsedOn, revoked_at AS revokedAt'

  api.get('/tokens', async (c) => {
    allow(c, 'admin', 'read')
    const result = await c.var.db.query(`SELECT ${TOKEN_FIELDS} FROM tokens ORDER BY created_at`)
    return c.json({ ok: true, tokens: result.rows })
  })

  /** Makes an access token. The token itself is in this answer and nowhere else. */
  api.post('/tokens', async (c) => {
    allow(c, 'admin', 'write')
    const { name, scope } = await body(c)
    if (typeof name !== 'string' || !name.trim()) throw new ApiError(422, 'name is required')
    if (scope !== 'read' && scope !== 'write') throw new ApiError(422, 'scope must be read or write')
    const id = randomId('', 12)
    const secret = randomSecret()
    const createdAt = now().toISOString()
    await c.var.db.query(
      'INSERT INTO tokens (id, name, secret_hash, scope, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [id, name.trim(), await sha256(secret), scope, createdAt, c.var.actor!.name],
    )
    return c.json({ ok: true, token: `${TOKEN_PREFIX}${id}_${secret}`, id, name: name.trim(), scope, createdAt }, 201)
  })

  api.delete('/tokens/:id', async (c) => {
    allow(c, 'admin', 'write')
    const result = await c.var.db.query('UPDATE tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [
      now().toISOString(),
      c.req.param('id'),
    ])
    if (result.changes === 0) throw new ApiError(404, 'no such access token, or already revoked')
    return c.json({ ok: true })
  })

  // --- history --------------------------------------------------------------

  api.get('/history', async (c) => {
    allow(c, options.historyAccess ?? 'member', 'read')
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 100) || 100, 1), 500)
    const before = Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER
    // a users entry names someone by their email, which only admins ever see
    const actor = c.var.actor
    const everyone = actor?.kind === 'person' && actor.role === 'admin' ? '' : "AND entity != 'users'"
    const result = await c.var.db.query(
      `SELECT seq, at, actor, actor_kind AS actorKind, action, entity, entity_id AS entityId, label, changes
       FROM history WHERE seq < ? ${everyone} ORDER BY seq DESC LIMIT ?`,
      [before, limit],
    )
    return c.json({ ok: true, entries: result.rows })
  })

  // --- users ----------------------------------------------------------------

  // a user's id is their email, which only admins ever see
  const userOut = (row: Record<string, unknown>) => {
    const { id, ...rest } = row
    return { email: id, ...rest }
  }

  api.get('/users', async (c) => {
    allow(c, 'admin', 'read')
    return c.json({ ok: true, rows: (await storeOf(c, schema.users).list()).map(userOut) })
  })

  api.post('/users', async (c) => {
    allow(c, 'admin', 'write')
    const { email, ...fields } = await body(c)
    const id = typeof email === 'string' ? email.trim().toLowerCase() : ''
    if (!/^[^@\s]+@[^@\s]+$/.test(id)) throw new ApiError(422, 'email must be an email address')
    return c.json({ ok: true, row: userOut(await storeOf(c, schema.users).create(fields, { id })) }, 201)
  })

  api.patch('/users/:email', async (c) => {
    allow(c, 'admin', 'write')
    const { rev, ...fields } = await body(c)
    const row = await storeOf(c, schema.users).update(c.req.param('email').toLowerCase(), fields, revOf(rev))
    return c.json({ ok: true, row: userOut(row) })
  })

  /** Takes someone off the allowlist and ends their sign-ins. */
  api.delete('/users/:email', async (c) => {
    allow(c, 'admin', 'write')
    const email = c.req.param('email').toLowerCase()
    await storeOf(c, schema.users).remove(email, revOf(c.req.query('rev')))
    await c.var.db.query('DELETE FROM sessions WHERE email = ?', [email])
    return c.json({ ok: true })
  })

  // --- the sheet -------------------------------------------------------------

  const failed = (error: unknown) => new ApiError(502, `the sheet could not be synced: ${error instanceof Error ? error.message : String(error)}`)

  /**
   * The web app calls this when someone opens it. Open to anyone, and cheap:
   * it only looks at the sheet when the last look is a few minutes old. Being
   * a request of its own, a pull has the whole cpu allowance to itself.
   */
  api.post('/sync/visit', async (c) => {
    const sheets = sheetsOf(c.env)
    if (!sheets) return c.json({ ok: true, ran: false })
    try {
      const { ran } = await sync.visit(c.var.db, sheets)
      return c.json({ ok: true, ran })
    } catch (error) {
      throw failed(error)
    }
  })

  /**
   * The sheet's "sync now": sends what's waiting and pulls the next tab. Let
   * in by the sync secret or as an admin. `done` is false while there's more;
   * the caller asks again until it's true.
   */
  api.post('/sync', async (c) => {
    const secret = c.req.header('x-sync-secret') ?? ''
    if (!(c.env.SYNC_SECRET && secret && sameString(secret, c.env.SYNC_SECRET))) allow(c, 'admin', 'write')
    const sheets = sheetsOf(c.env)
    if (!sheets) throw new ApiError(503, 'no sheet is connected to this app')
    try {
      return c.json({ ok: true, ...(await sync.syncNow(c.var.db, sheets, { removeMissing: c.req.query('missing') === 'remove' })) })
    } catch (error) {
      throw failed(error)
    }
  })

  // --- the app's own endpoints, then its tables --------------------------------

  options.routes?.(api, tools)

  for (const table of Object.values(schema.tables)) {
    const path = `/${table.name}`

    api.get(path, async (c) => {
      allow(c, table.read, 'read')
      return c.json({ ok: true, rows: await storeOf(c, table).list() })
    })

    api.get(`${path}/:id`, async (c) => {
      allow(c, table.read, 'read')
      const row = await storeOf(c, table).get(c.req.param('id'))
      if (!row) throw new ApiError(404, `no ${table.name} row with id ${c.req.param('id')}`)
      return c.json({ ok: true, row })
    })

    api.post(path, async (c) => {
      allow(c, table.write, 'write')
      // a client that may send a save twice (after a lost answer) names it, so the second adds nothing
      const requestId = c.req.header('x-request-id')?.slice(0, 100) || undefined
      return c.json({ ok: true, row: await storeOf(c, table).create(await body(c), { requestId }) }, 201)
    })

    api.patch(`${path}/:id`, async (c) => {
      allow(c, table.write, 'write')
      const { rev, ...fields } = await body(c)
      return c.json({ ok: true, row: await storeOf(c, table).update(c.req.param('id'), fields, revOf(rev)) })
    })

    api.delete(`${path}/:id`, async (c) => {
      allow(c, table.write, 'write')
      await storeOf(c, table).remove(c.req.param('id'), revOf(c.req.query('rev')))
      return c.json({ ok: true })
    })
  }

  const app = new Hono<AppEnv<E>>()
  app.route('/api/v1', api)
  app.notFound((c) => c.json({ ok: false, error: `no such endpoint: ${c.req.method} ${c.req.path}` }, 404))
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ ok: false, error: error.message, details: error.details }, error.status)
    console.error(error)
    return c.json({ ok: false, error: 'something went wrong on the server' }, 500)
  })
  /** A sync started by something other than a request, such as a scheduled trigger an app adds as a safety net. */
  const runSync = async (env: E) => {
    const sheets = sheetsOf(env)
    return sheets ? sync.syncNow(database(env), sheets) : null
  }
  return Object.assign(app, { sync: runSync })
}

function origins(list: string | undefined): string[] {
  return (list ?? '').split(',').map((origin) => origin.trim().replace(/\/$/, '')).filter(Boolean)
}
