/**
 * The cloudflare check: a throwaway hono worker with a d1 database whose
 * endpoints each stand in for something pomuku's backend does on every app
 * (read a whole catalog, read one row, save a row with its outbox entry,
 * compare a sheet with the database, run on a per-minute schedule). It exists
 * to be timed against the free plan's limits, then removed.
 *
 * A worker can't time its own cpu: its clock only moves when it waits on
 * something. So `app` in the server-timing header is wall time including the
 * database, `sql` is what d1 reports for the queries, and cpu time comes from
 * the worker's logs (`npm run measure -- cpu`).
 */
import { Hono } from 'hono'
import { COLUMNS, DATA_COLUMNS, rowId, seedRow, threeWay } from './shared.js'


const api = new Hono()

// The secret guards everything that touches the database; only the health
// check is open, like the apps' own health endpoints.
api.use('*', async (c, next) => {
  c.set('t0', Date.now())
  if (c.req.path === '/health') return next()
  const expected = c.env.CHECK_SECRET
  if (!expected) return c.json({ ok: false, error: 'CHECK_SECRET is not set on the worker' }, 503)
  if (!(await sameString(c.req.header('x-check-secret') ?? '', expected))) {
    return c.json({ ok: false, error: 'wrong or missing x-check-secret header' }, 401)
  }
  return next()
})

api.get('/health', (c) => c.json({ ok: true, colo: c.req.raw.cf?.colo ?? null }))

/** Drops and recreates every table. */
api.post('/reset', async (c) => {
  const cols = DATA_COLUMNS.map((k) => `${k} TEXT`).join(', ')
  const results = await c.env.DB.batch([
    c.env.DB.prepare('DROP TABLE IF EXISTS rows'),
    c.env.DB.prepare('DROP TABLE IF EXISTS snapshot'),
    c.env.DB.prepare('DROP TABLE IF EXISTS outbox'),
    c.env.DB.prepare(`CREATE TABLE rows (id TEXT PRIMARY KEY, ${cols}, updated_at TEXT)`),
    // the values each row had when the sheet and the database last agreed
    c.env.DB.prepare(`CREATE TABLE snapshot (id TEXT PRIMARY KEY, ${cols})`),
    c.env.DB.prepare('CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, row_id TEXT, change TEXT, at TEXT)'),
    c.env.DB.prepare('CREATE TABLE IF NOT EXISTS ticks (seq INTEGER PRIMARY KEY AUTOINCREMENT, scheduled TEXT, ran TEXT)'),
  ])
  return answer(c, { ok: true }, results)
})

/**
 * Inserts rows `from` … `from + count - 1` into both tables. The caller seeds
 * in chunks so that no single request does thousands of statements.
 */
api.post('/seed', async (c) => {
  const from = Number(c.req.query('from') ?? 0)
  const count = Math.min(Number(c.req.query('count') ?? 250), 500)
  const marks = Array.from({ length: COLUMNS + 1 }, () => '?').join(', ')
  const insertRow = c.env.DB.prepare(`INSERT INTO rows (id, ${DATA_COLUMNS.join(', ')}, updated_at) VALUES (${marks}, ?)`)
  const insertSnapshot = c.env.DB.prepare(`INSERT INTO snapshot (id, ${DATA_COLUMNS.join(', ')}) VALUES (${marks})`)
  const now = new Date().toISOString()
  const statements = []
  for (let i = from; i < from + count; i++) {
    const values = seedRow(i)
    statements.push(insertRow.bind(...values, now), insertSnapshot.bind(...values))
  }
  const results = await c.env.DB.batch(statements)
  return answer(c, { ok: true, from, count }, results)
})

/** The whole table, the way an app's first load reads its catalog. */
api.get('/read-all', async (c) => {
  const result = await c.env.DB.prepare('SELECT * FROM rows').all()
  return answer(c, { ok: true, count: result.results.length, rows: result.results }, [result])
})

api.get('/read-one', async (c) => {
  const result = await c.env.DB.prepare('SELECT * FROM rows WHERE id = ?').bind(c.req.query('id') ?? rowId(0)).all()
  return answer(c, { ok: true, row: result.results[0] ?? null }, [result])
})

/** A save: the row and its outbox entry in one transaction. */
api.post('/write', async (c) => {
  const id = c.req.query('id') ?? rowId(0)
  const value = `edited in the app ${Date.now()}`
  const now = new Date().toISOString()
  const results = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE rows SET c1 = ?, updated_at = ? WHERE id = ?').bind(value, now, id),
    c.env.DB.prepare('INSERT INTO outbox (row_id, change, at) VALUES (?, ?, ?)').bind(id, JSON.stringify({ c1: value }), now),
  ])
  return answer(c, { ok: true, id }, results)
})

/**
 * A pull: the body is a sheet as the sheets api returns it (`values`, the
 * first row being the headers). Every row is compared with the database and
 * with the last synced snapshot, cell by cell. Nothing is written; the answer
 * is what a pull would have to do.
 */
api.post('/compare', async (c) => {
  const { values } = await c.req.json()
  const [rows, snapshot] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT * FROM rows'),
    c.env.DB.prepare('SELECT * FROM snapshot'),
  ])
  const plan = threeWay(values, rows.results, snapshot.results)
  return answer(c, { ok: true, sheetRows: values.length - 1, dbRows: rows.results.length, ...plan }, [rows, snapshot])
})

api.get('/ticks', async (c) => {
  const result = await c.env.DB.prepare('SELECT * FROM ticks ORDER BY seq DESC LIMIT 200').all()
  return answer(c, { ok: true, count: result.results.length, rows: result.results }, [result])
})

api.notFound((c) => c.json({ ok: false, error: `no such endpoint: ${c.req.path}` }, 404))

// --- helpers ----------------------------------------------------------------

function answer(c, body, results) {
  const meta = results.map((r) => r.meta)
  const sum = (key) => meta.reduce((total, m) => total + (m[key] ?? 0), 0)
  const d1 = { rowsRead: sum('rows_read'), rowsWritten: sum('rows_written'), sqlMs: round(sum('duration')), statements: meta.length }
  c.header('server-timing', `app;dur=${Date.now() - c.get('t0')}, sql;dur=${d1.sqlMs}`)
  return c.json({ ...body, d1 })
}

async function sameString(a, b) {
  const digest = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [x, y] = await Promise.all([digest(a), digest(b)])
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

function round(n) {
  return Math.round(n * 100) / 100
}

export default {
  fetch: api.fetch,
  async scheduled(controller, env) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS ticks (seq INTEGER PRIMARY KEY AUTOINCREMENT, scheduled TEXT, ran TEXT)').run()
    await env.DB.prepare('INSERT INTO ticks (scheduled, ran) VALUES (?, ?)')
      .bind(new Date(controller.scheduledTime).toISOString(), new Date().toISOString())
      .run()
  },
}
