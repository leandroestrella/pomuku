/**
 * The example app, run for real: its hono app on a d1 database from
 * wrangler's local runtime, with a pretend google signing the id tokens. This is where the
 * server package is tested end to end, and where each endpoint's cost in
 * database rows is reported and held to a ceiling.
 */
import { d1, migrate, type Change } from '@lndrstrll/pomuku-server'
import { databaseUse, testD1, testGoogle } from '@lndrstrll/pomuku-server/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '@lndrstrll/pomuku-server'
import { defineSchema, table, text } from '@lndrstrll/pomuku-server/schema'
import { schema, type Book } from './schema.js'
import { library } from './worker.js'

const ORIGIN = 'https://library.example'
const ADMIN = 'ada@example.com'

let env: { DB: D1Database; GOOGLE_CLIENT_ID: string; ALLOWED_ORIGINS: string; ADMIN_EMAILS: string }
let google: Awaited<ReturnType<typeof testGoogle>>
let dispose: () => Promise<void>
let clock = new Date('2026-10-02T10:00:00Z')
const pushed: Change[][] = []
const deferred: Promise<unknown>[] = []
const context = { waitUntil: (work: Promise<unknown>) => void deferred.push(work), passThroughOnException() {} } as unknown as ExecutionContext

let app: ReturnType<typeof library>

async function call(method: string, path: string, options: { token?: string; body?: unknown; origin?: string } = {}) {
  const headers: Record<string, string> = {}
  if (options.token) headers.authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (options.origin) headers.origin = options.origin
  const response = await app.fetch(
    new Request(`https://api.example/api/v1${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) }),
    env,
    context,
  )
  return { response, status: response.status, json: (await response.json()) as any }
}

async function signIn(email: string) {
  const { json } = await call('POST', '/session', { body: { credential: await google.sign({ email }) } })
  return json.token as string
}

beforeAll(async () => {
  const database = await testD1()
  dispose = database.dispose
  google = await testGoogle()
  env = { DB: database.binding, GOOGLE_CLIENT_ID: google.clientId, ALLOWED_ORIGINS: `${ORIGIN}, http://localhost:5173/`, ADMIN_EMAILS: ADMIN }
  await migrate(d1(env.DB), schema)
  app = library({
    verifyGoogleToken: google.verify,
    now: () => clock,
    afterWrite: async ({ changes }) => void pushed.push(changes),
  })
})
afterAll(() => dispose())

describe('health', () => {
  it('answers without signing in and without touching the database', async () => {
    const { status, json, response } = await call('GET', '/health')
    expect(status).toBe(200)
    expect(json).toEqual({ ok: true, app: 'pomuku-example-library', version: '0.0.0' })
    expect(response.headers.get('server-timing')).toBeNull()
  })
})

describe('every answer', () => {
  it('is kept by nobody on the way, and never taken for a page, refusals included', async () => {
    for (const path of ['/health', '/books', '/notes', '/nothing-here']) {
      const { headers } = (await call('GET', path)).response
      expect([path, headers.get('cache-control'), headers.get('x-content-type-options')]).toEqual([path, 'no-store', 'nosniff'])
    }
  })
})

describe('sign-in', () => {
  it('does not read a sign-in request far larger than any real one', async () => {
    const { status, json } = await call('POST', '/session', { body: { credential: 'x'.repeat(20_000) } })
    expect([status, json.error]).toEqual([413, 'the sign-in request is too large'])
  })

  it('turns a google id token into a session for an admin named in the settings, creating their users row', async () => {
    const { status, json } = await call('POST', '/session', { body: { credential: await google.sign({ email: ADMIN, name: 'Ada L.' }) } })
    expect(status).toBe(201)
    expect(json.token).toMatch(/^pms_/)
    expect(json.user).toEqual({ name: 'Ada L.', language: '', role: 'admin' })
    expect(json.expiresAt).toBe('2026-11-01T10:00:00.000Z')

    const me = await call('GET', '/session', { token: json.token })
    expect(me.json).toEqual({ ok: true, user: { name: 'Ada L.', language: '', role: 'admin' } })
  })

  it('refuses someone who is not on the allowlist, a bad token, and a token for another app', async () => {
    const stranger = await call('POST', '/session', { body: { credential: await google.sign({ email: 'eve@example.com' }) } })
    expect([stranger.status, stranger.json.error]).toEqual([403, 'not on the allowlist'])
    const garbage = await call('POST', '/session', { body: { credential: 'nope' } })
    expect([garbage.status, garbage.json.error]).toEqual([401, 'invalid or expired token'])
    const other = await call('POST', '/session', { body: { credential: await google.sign({ email: ADMIN, aud: 'another-app' }) } })
    expect([other.status, other.json.error]).toEqual([401, 'token audience mismatch'])
  })

  it('lets an admin add someone to the allowlist, who can then sign in as a member', async () => {
    const admin = await signIn(ADMIN)
    const added = await call('POST', '/users', { token: admin, body: { email: 'Bob@Example.com', name: 'Bob', language: 'it', owner: 'Bob' } })
    expect(added.status).toBe(201)
    expect(added.json.row).toMatchObject({ email: 'bob@example.com', name: 'Bob', role: null, owner: 'Bob', rev: 1 })

    const bob = await call('POST', '/session', { body: { credential: await google.sign({ email: 'bob@example.com' }) } })
    expect(bob.json.user).toEqual({ name: 'Bob', language: 'it', role: 'member' })
    expect((await call('GET', '/users', { token: bob.json.token })).status).toBe(403)
    expect((await call('POST', '/tokens', { token: bob.json.token, body: { name: 'x', scope: 'read' } })).status).toBe(403)
  })

  it('ends a session on sign-out, on its expiry, and when the person is taken off the allowlist', async () => {
    const admin = await signIn(ADMIN)
    const first = await signIn('bob@example.com')
    expect((await call('DELETE', '/session', { token: first })).status).toBe(200)
    expect((await call('GET', '/session', { token: first })).status).toBe(401)

    const second = await signIn('bob@example.com')
    const now = clock
    clock = new Date('2026-11-02T10:00:00Z')
    expect((await call('GET', '/session', { token: second })).status).toBe(401)
    clock = now

    await call('POST', '/users', { token: admin, body: { email: 'cy@example.com', name: 'Cy' } })
    const cy = await signIn('cy@example.com')
    expect((await call('DELETE', '/users/cy@example.com', { token: admin })).status).toBe(200)
    expect((await call('GET', '/session', { token: cy })).status).toBe(401)
  })
})

describe('rows', () => {
  let bob: string
  let book: Book

  beforeAll(async () => {
    bob = await signIn('bob@example.com')
  })

  it('refuses a write from nobody, and reads a public table without signing in', async () => {
    expect((await call('POST', '/books', { body: { title: 'x' } })).status).toBe(401)
    expect((await call('GET', '/books')).json).toEqual({ ok: true, rows: [] })
    expect((await call('GET', '/notes')).status).toBe(401)
  })

  it('creates a row with the id the app mints, and says what is wrong with one that does not validate', async () => {
    const created = await call('POST', '/books', { token: bob, body: { title: ' 1984 ', author: 'George Orwell', year: 1950, languages: ['English'] } })
    expect(created.status).toBe(201)
    book = created.json.row
    expect(book).toEqual({
      id: 'ORW-198-1950', rev: 1, updatedAt: '2026-10-02T10:00:00.000Z',
      title: '1984', author: 'George Orwell', year: 1950, languages: ['English'], owner: null, borrowed: null, loanDate: null, archived: null,
    })
    expect((await call('GET', '/books/ORW-198-1950')).json.row).toEqual(book)

    const again = await call('POST', '/books', { token: bob, body: { title: '1984', author: 'George Orwell', year: 1950 } })
    expect(again.json.row.id).toBe('ORW-198-1950-2')

    const bad = await call('POST', '/books', { token: bob, body: { author: 'Nobody', year: 'soon' } })
    expect(bad.status).toBe(422)
    expect(bad.json.details).toEqual([
      { field: 'title', message: 'is required' },
      { field: 'year', message: 'must be a whole number' },
    ])
  })

  it('updates the fields sent, counts the save, and refuses a save made from an outdated copy', async () => {
    clock = new Date('2026-10-02T11:00:00Z')
    const saved = await call('PATCH', `/books/${book.id}`, { token: bob, body: { rev: 1, borrowed: true, loanDate: '2026-10-02' } })
    expect(saved.json.row).toMatchObject({ rev: 2, borrowed: true, loanDate: '2026-10-02', title: '1984', updatedAt: '2026-10-02T11:00:00.000Z' })

    const stale = await call('PATCH', `/books/${book.id}`, { token: bob, body: { rev: 1, borrowed: false } })
    expect(stale.status).toBe(409)
    expect(stale.json.details.row.rev).toBe(2)
    expect((await call('GET', `/books/${book.id}`)).json.row.borrowed).toBe(true)
  })

  it('writes nothing when a save changes nothing', async () => {
    const before = (await call('GET', '/history', { token: bob })).json.entries.length
    const same = await call('PATCH', `/books/${book.id}`, { token: bob, body: { borrowed: true } })
    expect(same.json.row.rev).toBe(2)
    expect(databaseUse(same.response).written).toBe(0)
    expect((await call('GET', '/history', { token: bob })).json.entries.length).toBe(before)
  })

  it('answers 404 for a row or an endpoint that is not there, and 400 for a body that is not json', async () => {
    expect((await call('GET', '/books/NOPE')).status).toBe(404)
    expect((await call('PATCH', '/books/NOPE', { token: bob, body: { title: 'x' } })).status).toBe(404)
    expect((await call('GET', '/shelves')).status).toBe(404)
    const response = await app.fetch(
      new Request('https://api.example/api/v1/books', { method: 'POST', headers: { authorization: `Bearer ${bob}` }, body: '{' }),
      env,
      context,
    )
    expect(response.status).toBe(400)
  })

  it('deletes a row, and logs every write with who made it', async () => {
    expect((await call('DELETE', '/books/ORW-198-1950-2?rev=7', { token: bob })).status).toBe(409)
    expect((await call('DELETE', '/books/ORW-198-1950-2?rev=1', { token: bob })).status).toBe(200)
    expect((await call('GET', '/books/ORW-198-1950-2')).status).toBe(404)

    const { entries } = (await call('GET', '/history?limit=3', { token: bob })).json
    expect(entries.map((e: any) => [e.actor, e.actorKind, e.action, e.entity, e.entityId, e.label, e.changes])).toEqual([
      ['Bob', 'person', 'delete', 'books', 'ORW-198-1950-2', '1984', 'title: 1984; author: George Orwell; year: 1950'],
      ['Bob', 'person', 'update', 'books', 'ORW-198-1950', '1984', 'borrowed:  → true; loanDate:  → 2026-10-02'],
      ['Bob', 'person', 'create', 'books', 'ORW-198-1950-2', '1984', 'title: 1984; author: George Orwell; year: 1950'],
    ])
    const older = (await call('GET', `/history?limit=1&before=${entries[2].seq}`, { token: bob })).json.entries
    expect(older[0].changes).toBe('title: 1984; author: George Orwell; year: 1950; languages: English')
  })

  it('shows changes to the allowlist, which name people by email, to admins only', async () => {
    const seen = async (token: string) => (await call('GET', '/history?limit=500', { token })).json.entries.map((e: any) => e.entity)
    expect(await seen(await signIn(ADMIN))).toContain('users')
    expect(await seen(bob)).not.toContain('users')
    expect(await seen(bob)).toContain('books')
  })

  it("leaves a table only admins may read out of everyone else's history", async () => {
    const own = defineSchema({ tables: { salaries: table({ tab: 'Salaries', columns: { amount: text('Amount') }, read: 'admin', write: 'admin' }), books: table({ tab: 'Books', columns: { title: text('Title') } }) } })
    const database = await testD1()
    try {
      const db = d1(database.binding)
      await migrate(db, own)
      const secret = 'a'.repeat(64)
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
      await db.query("INSERT INTO tokens (id, name, secret_hash, scope, created_at, created_by) VALUES ('t1', 'assistant', ?, 'read', '', '')", [hash])
      for (const entity of ['salaries', 'books'])
        await db.query("INSERT INTO history (at, actor, actor_kind, action, entity, entity_id, label, changes) VALUES ('', 'Ada', 'person', 'create', ?, 'x', '', 'amount: 100')", [entity])
      const made = createApp({ name: 'own', schema: own, sheets: () => null })
      const response = await made.fetch(new Request('https://api.example/api/v1/history', { headers: { authorization: `Bearer pmt_t1_${secret}` } }), { DB: database.binding } as never, context)
      expect(response.status).toBe(200)
      expect(((await response.json()) as any).entries.map((entry: any) => entry.entity)).toEqual(['books'])
    } finally {
      await database.dispose()
    }
  })

  it('queues every changed row for the sheet, and hands the changes to the work that runs after the answer', async () => {
    const { results } = await env.DB.prepare("SELECT entity, entity_id, op FROM outbox WHERE entity = 'books' ORDER BY seq").all()
    expect(results).toEqual([
      { entity: 'books', entity_id: 'ORW-198-1950', op: 'upsert' },
      { entity: 'books', entity_id: 'ORW-198-1950-2', op: 'upsert' },
      { entity: 'books', entity_id: 'ORW-198-1950', op: 'upsert' },
      { entity: 'books', entity_id: 'ORW-198-1950-2', op: 'delete' },
    ])
    await Promise.all(deferred)
    const books = pushed.flat().filter((change) => change.entity === 'books')
    expect(books).toHaveLength(4)
    expect(books.at(-1)).toEqual({ entity: 'books', id: 'ORW-198-1950-2', op: 'delete' })
  })

  it('adds nothing when a save that named itself is sent again, and answers with the row it made', async () => {
    const send = async () =>
      (await app.fetch(
        new Request('https://api.example/api/v1/notes', {
          method: 'POST',
          headers: { authorization: `Bearer ${bob}`, 'content-type': 'application/json', 'x-request-id': 'req-1' },
          body: JSON.stringify({ bookId: 'ORW-198-1950', text: 'sent twice' }),
        }),
        env,
        context,
      )).json() as Promise<any>
    const first = await send()
    const second = await send()
    expect(second.row).toEqual(first.row)
    expect((await call('GET', '/notes', { token: bob })).json.rows).toHaveLength(1)
    await call('DELETE', `/notes/${first.row.id}`, { token: bob })
  })

  it('lets someone change the language their account opens in, and nothing else about themselves', async () => {
    const changed = await call('PATCH', '/session', { token: bob, body: { language: 'es' } })
    expect(changed.json).toEqual({ ok: true, user: { name: 'Bob', language: 'es', role: 'member' } })
    expect((await call('GET', '/session', { token: bob })).json.user.language).toBe('es')
    expect((await call('PATCH', '/session', { token: bob, body: { language: 7 } })).status).toBe(422)
    expect((await call('PATCH', '/session', { body: { language: 'it' } })).status).toBe(401)
    await call('PATCH', '/session', { token: bob, body: { language: 'it' } })
  })

  it("serves the app's own endpoint", async () => {
    expect((await call('GET', '/overview')).json).toEqual({ ok: true, books: 1, onLoan: 1 })
  })
})

describe('access tokens', () => {
  let admin: string
  let reader: string
  let writer: { token: string; id: string }

  beforeAll(async () => {
    admin = await signIn(ADMIN)
  })

  it('are made by an admin, shown once, and listed without their secret', async () => {
    const read = await call('POST', '/tokens', { token: admin, body: { name: 'dashboard', scope: 'read' } })
    const write = await call('POST', '/tokens', { token: admin, body: { name: 'assistant', scope: 'write' } })
    expect(read.status).toBe(201)
    expect(read.json.token).toMatch(/^pmt_[a-z0-9]{12}_/)
    reader = read.json.token
    writer = write.json

    const listed = (await call('GET', '/tokens', { token: admin })).json.tokens
    expect(listed.map((t: any) => [t.name, t.scope, t.createdBy, t.revokedAt])).toEqual([
      ['dashboard', 'read', 'Ada L.', null],
      ['assistant', 'write', 'Ada L.', null],
    ])
    // everything after `pmt_<id>_`: the secret may hold a `_` of its own
    expect(JSON.stringify(listed)).not.toContain(reader.replace(/^pmt_[a-z0-9]+_/, ''))
    expect((await call('POST', '/tokens', { token: admin, body: { name: 'x', scope: 'everything' } })).status).toBe(422)
  })

  it('a read token reads member tables and cannot write; a write token writes, logged under its name', async () => {
    expect((await call('GET', '/notes', { token: reader })).status).toBe(200)
    expect((await call('GET', '/session', { token: reader })).json).toEqual({ ok: true, token: { name: 'dashboard', scope: 'read' } })
    const refused = await call('POST', '/notes', { token: reader, body: { bookId: 'ORW-198-1950', text: 'no' } })
    expect([refused.status, refused.json.error]).toEqual([403, 'this access token can only read'])

    const note = await call('POST', '/notes', { token: writer.token, body: { bookId: 'ORW-198-1950', text: 'first edition?' } })
    expect(note.status).toBe(201)
    expect(note.json.row.id).toMatch(/^[2-9a-hjkmnp-z]{8}$/)
    const [entry] = (await call('GET', '/history?limit=1', { token: admin })).json.entries
    expect([entry.actor, entry.actorKind, entry.entity]).toEqual(['assistant', 'token', 'notes'])
  })

  it('cannot do what only a signed-in admin can', async () => {
    expect((await call('GET', '/users', { token: writer.token })).status).toBe(403)
    expect((await call('POST', '/tokens', { token: writer.token, body: { name: 'more', scope: 'write' } })).status).toBe(403)
  })

  it('note the day they were last used, once a day', async () => {
    await Promise.all(deferred)
    const day = async () => (await call('GET', '/tokens', { token: admin })).json.tokens.find((t: any) => t.name === 'dashboard').lastUsedOn
    expect(await day()).toBe('2026-10-02')
    const before = deferred.length
    await call('GET', '/notes', { token: reader })
    expect(deferred.length).toBe(before)
  })

  it('stop working once revoked, or with a wrong secret', async () => {
    expect((await call('GET', '/notes', { token: `${reader}x` })).status).toBe(401)
    expect((await call('GET', '/notes', { token: 'pmt_nobody_secret' })).status).toBe(401)
    expect((await call('GET', '/notes', { token: 'something-else' })).status).toBe(401)
    expect((await call('DELETE', `/tokens/${writer.id}`, { token: admin })).status).toBe(200)
    expect((await call('GET', '/notes', { token: writer.token })).status).toBe(401)
    expect((await call('DELETE', `/tokens/${writer.id}`, { token: admin })).status).toBe(404)
  })
})

describe('calls from the web app on another origin', () => {
  it('allows the listed origins, on answers and on refusals alike, and no other', async () => {
    const allowed = await call('GET', '/books', { origin: ORIGIN })
    expect(allowed.response.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(allowed.response.headers.get('access-control-expose-headers')).toBe('server-timing')
    const local = await call('GET', '/health', { origin: 'http://localhost:5173' })
    expect(local.response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')

    const refused = await call('GET', '/notes', { origin: ORIGIN })
    expect(refused.status).toBe(401)
    expect(refused.response.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    const expired = await call('GET', '/notes', { origin: ORIGIN, token: 'pms_gone' })
    expect(expired.status).toBe(401)
    expect(expired.response.headers.get('access-control-allow-origin')).toBe(ORIGIN)

    const stranger = await call('GET', '/books', { origin: 'https://elsewhere.example' })
    expect(stranger.response.headers.get('access-control-allow-origin')).toBeNull()
  })

  it("answers the browser's permission check for a request carrying a token, to be remembered for a day", async () => {
    const response = await app.fetch(
      new Request('https://api.example/api/v1/books/ORW-198-1950', {
        method: 'OPTIONS',
        headers: { origin: ORIGIN, 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'authorization, content-type' },
      }),
      env,
      context,
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-methods')).toContain('PATCH')
    expect(response.headers.get('access-control-allow-headers')).toBe('authorization,content-type,x-request-id')
    expect(response.headers.get('access-control-max-age')).toBe('86400')
  })
})

/**
 * What each endpoint costs in d1's own count of rows, the unit the free plan
 * caps by the day (5 million read, 100,000 written). The ceilings are what was
 * measured; a change that makes an endpoint cost more fails here first.
 * Signed-in requests read 2 rows more than public ones: the session and its user.
 */
describe('rows read and written per endpoint', () => {
  it('stays within what each endpoint was measured to cost', async () => {
    const admin = await signIn(ADMIN)
    const made = await call('POST', '/tokens', { token: admin, body: { name: 'report', scope: 'write' } })
    for (let i = 0; i < 20; i++) await call('POST', '/books', { token: admin, body: { title: `Shelf filler ${i}`, year: 2000 + i } })
    const count = (await call('GET', '/books')).json.rows.length
    const one = 'ORW-198-1950'
    const rev = (await call('GET', `/books/${one}`)).json.row.rev

    const cases: [string, () => Promise<{ response: Response; status: number }>, { read: number; written: number }][] = [
      ['GET /health', () => call('GET', '/health'), { read: 0, written: 0 }],
      ['POST /session (sign in)', async () => call('POST', '/session', { body: { credential: await google.sign({ email: 'bob@example.com' }) } }), { read: 4, written: 3 }],
      ['GET /session', () => call('GET', '/session', { token: admin }), { read: 2, written: 0 }],
      [`GET /books (${count} rows, public)`, () => call('GET', '/books'), { read: count, written: 0 }],
      ['GET /books/:id (public)', () => call('GET', `/books/${one}`), { read: 1, written: 0 }],
      ['GET /notes (signed in)', () => call('GET', '/notes', { token: admin }), { read: 3, written: 0 }],
      ['GET /notes (access token)', () => call('GET', '/notes', { token: made.json.token }), { read: 2, written: 0 }],
      ['POST /books', () => call('POST', '/books', { token: admin, body: { title: 'Emma', author: 'Jane Austen', year: 1815 } }), { read: 2, written: 4 }],
      ['PATCH /books/:id', () => call('PATCH', `/books/${one}`, { token: admin, body: { rev, owner: 'Ada' } }), { read: 4, written: 3 }],
      ['DELETE /books/:id', () => call('DELETE', '/books/AUS-EMM-1815', { token: admin }), { read: 4, written: 3 }],
      ['GET /history', () => call('GET', '/history?limit=50', { token: admin }), { read: 52, written: 0 }],
    ]

    const report: Record<string, { status: number; read: number; written: number; statements: number }> = {}
    for (const [name, run, ceiling] of cases) {
      const { response, status } = await run()
      const use = databaseUse(response)
      report[name] = { status, ...use }
      expect(status, name).toBeLessThan(300)
      expect(use.read, `${name}: rows read`).toBeLessThanOrEqual(ceiling.read)
      expect(use.written, `${name}: rows written`).toBeLessThanOrEqual(ceiling.written)
    }
    console.table(report)
  })
})
