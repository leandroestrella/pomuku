/**
 * The host check: a throwaway hono app whose endpoints each answer one of the
 * questions pomuku's backend depends on (node version, `node:sqlite`, memory
 * and process limits, cron cadence, cold starts). It is deliberately a single
 * file with no state beyond one sqlite file, so it bundles into one script
 * that runs with no `node_modules`, the same way the real backend will ship.
 *
 * Every endpoint is reachable both under `/api/…` and at the root, because
 * whether passenger strips the application url's path before handing the
 * request to node is one of the things being checked; `path` in the answers
 * shows which one arrived.
 */
import { Hono } from 'hono'
import { spawn } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import v8 from 'node:v8'

// performance.now() counts from the moment the process started, so at this
// point it's how long node took to start and load this bundle.
const state = {
  pid: process.pid,
  startedAt: new Date(Date.now() - performance.now()).toISOString(),
  loadedMs: round(performance.now()),
  readyMs: null,
  firstRequestMs: null,
  requests: 0,
}

// node 22 and 23 print an ExperimentalWarning when `node:sqlite` loads; keep
// every warning so /env can show whether one appeared.
const warnings = []
process.on('warning', (w) => warnings.push(`${w.name}: ${w.message}`))

/** Called by the entry point once the server is listening. */
export function markReady() {
  state.readyMs ??= round(performance.now())
}

const api = new Hono()

// The secret guards everything that writes, allocates or spawns; only the
// health check is open, like the apps' own health endpoints.
function requireSecret(c) {
  const expected = process.env.CHECK_SECRET
  if (!expected) return c.json({ ok: false, error: 'CHECK_SECRET is not set on the host' }, 503)
  const given = c.req.header('x-check-secret') ?? ''
  const digest = (s) => createHash('sha256').update(s).digest()
  if (!timingSafeEqual(digest(given), digest(expected))) {
    return c.json({ ok: false, error: 'wrong or missing x-check-secret header' }, 401)
  }
  return null
}

api.get('/health', (c) =>
  c.json({
    ok: true,
    path: c.req.path,
    pid: state.pid,
    cold: state.requests === 1,
    requests: state.requests,
    uptimeS: round(process.uptime()),
    startedAt: state.startedAt,
    loadedMs: state.loadedMs,
    readyMs: state.readyMs,
    firstRequestMs: state.firstRequestMs,
  }),
)

api.get('/env', (c) => {
  const denied = requireSecret(c)
  if (denied) return denied
  const mb = (n) => round(n / 2 ** 20)
  const mem = process.memoryUsage()
  return c.json({
    ok: true,
    path: c.req.path,
    node: process.version,
    versions: process.versions,
    execArgv: process.execArgv,
    argv: process.argv,
    cwd: process.cwd(),
    platform: `${process.platform} ${process.arch} ${os.release()}`,
    uid: process.getuid?.(),
    cpus: os.cpus().length,
    loadavg: os.loadavg(),
    hostMemMb: { total: mb(os.totalmem()), free: mb(os.freemem()) },
    processMemMb: { rss: mb(mem.rss), heapTotal: mb(mem.heapTotal), heapUsed: mb(mem.heapUsed) },
    heapLimitMb: mb(v8.getHeapStatistics().heap_size_limit),
    ulimits: parseLimits(readText('/proc/self/limits')),
    status: pickStatus(readText('/proc/self/status')),
    cgroup: {
      membership: readText('/proc/self/cgroup')?.trim() ?? null,
      memoryMax: readText('/sys/fs/cgroup/memory.max')?.trim() ?? null,
      pidsMax: readText('/sys/fs/cgroup/pids.max')?.trim() ?? null,
      memoryLimitV1: readText('/sys/fs/cgroup/memory/memory.limit_in_bytes')?.trim() ?? null,
    },
    // names only: values can hold secrets
    envNames: Object.keys(process.env).sort(),
    nodeEnv: process.env.NODE_ENV ?? null,
    warnings,
  })
})

api.get('/sqlite', async (c) => {
  const denied = requireSecret(c)
  if (denied) return denied
  const t0 = performance.now()
  let db
  try {
    db = await openDb()
  } catch (error) {
    return c.json({ ok: false, stage: 'open', error: String(error), node: process.version, execArgv: process.execArgv, warnings }, 500)
  }
  const openMs = round(performance.now() - t0)

  const insert = db.prepare('INSERT INTO writes (at, pid, payload) VALUES (?, ?, ?)')
  let t = performance.now()
  insert.run(new Date().toISOString(), process.pid, 'one')
  const oneInsertMs = round(performance.now() - t)

  t = performance.now()
  db.exec('BEGIN')
  for (let i = 0; i < 1000; i++) insert.run(new Date().toISOString(), process.pid, `batch ${i}`)
  db.exec('COMMIT')
  const thousandInsertsMs = round(performance.now() - t)

  t = performance.now()
  const { rows } = db.prepare('SELECT count(*) AS rows FROM writes').get()
  const countMs = round(performance.now() - t)

  return c.json({
    ok: true,
    path: c.req.path,
    node: process.version,
    sqlite: db.prepare('SELECT sqlite_version() AS v').get().v,
    journalMode: db.prepare('PRAGMA journal_mode').get().journal_mode,
    file: dbPath(),
    fileKb: round(statSync(dbPath()).size / 1024),
    rows,
    ms: { open: openMs, oneInsert: oneInsertMs, thousandInsertsInOneTransaction: thousandInsertsMs, count: countMs },
    warnings,
  })
})

// What the host's per-minute cron job calls. In pomuku this is where the
// outbox gets pushed to the sheet; here it only records that it ran, which
// process answered, and whether that process had just started.
api.on(['GET', 'POST'], '/cron', async (c) => {
  const denied = requireSecret(c)
  if (denied) return denied
  const db = await openDb()
  const tick = { at: new Date().toISOString(), pid: process.pid, uptimeS: round(process.uptime()), cold: state.requests === 1 }
  db.prepare('INSERT INTO ticks (at, pid, uptime_s, cold) VALUES (?, ?, ?, ?)').run(tick.at, tick.pid, tick.uptimeS, tick.cold ? 1 : 0)
  return c.json({ ok: true, path: c.req.path, ...tick })
})

// The recorded cron ticks, with the gaps between them and every change of
// process: a steady one-minute gap with one pid means cron runs every minute
// and keeps the app warm.
api.get('/ticks', async (c) => {
  const denied = requireSecret(c)
  if (denied) return denied
  const limit = clampInt(c.req.query('limit'), 1, 10000, 500)
  const db = await openDb()
  const rows = db.prepare('SELECT at, pid, uptime_s AS uptimeS, cold FROM ticks ORDER BY id DESC LIMIT ?').all(limit).reverse()
  const gapsS = rows.slice(1).map((r, i) => round((Date.parse(r.at) - Date.parse(rows[i].at)) / 1000))
  const sorted = [...gapsS].sort((a, b) => a - b)
  const restarts = rows.slice(1).filter((r, i) => r.pid !== rows[i].pid)
  return c.json({
    ok: true,
    ticks: rows.length,
    first: rows[0]?.at ?? null,
    last: rows.at(-1)?.at ?? null,
    gapS: sorted.length ? { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) } : null,
    gapsOver90S: gapsS.filter((g) => g > 90).length,
    distinctPids: new Set(rows.map((r) => r.pid)).size,
    processChanges: restarts.map((r) => ({ at: r.at, pid: r.pid, uptimeS: r.uptimeS, cold: !!r.cold })),
    rows,
  })
})

// Allocates and touches `mb` megabytes, then lets them go, to find where the
// host's memory limit bites: an error here, or a dropped connection and a new
// pid on the next request, means the limit was hit.
api.get('/mem', (c) => {
  const denied = requireSecret(c)
  if (denied) return denied
  const requestedMb = clampInt(c.req.query('mb'), 1, 4096, 64)
  const chunks = []
  let error = null
  try {
    for (let i = 0; i < requestedMb; i++) chunks.push(Buffer.alloc(2 ** 20, 1))
  } catch (e) {
    error = String(e)
  }
  const rssMb = round(process.memoryUsage().rss / 2 ** 20)
  const allocatedMb = chunks.length
  chunks.length = 0
  return c.json({ ok: !error, pid: process.pid, requestedMb, allocatedMb, rssMb, error })
})

// Starts `n` short-lived child processes at once, to find the host's process
// limit (on cloudlinux, threads count towards it too).
api.get('/procs', async (c) => {
  const denied = requireSecret(c)
  if (denied) return denied
  const requested = clampInt(c.req.query('n'), 1, 500, 10)
  const children = []
  const outcomes = await Promise.all(
    Array.from({ length: requested }, () => {
      try {
        const child = spawn('sleep', ['5'], { stdio: 'ignore' })
        children.push(child)
        return new Promise((resolve) => {
          child.once('spawn', () => resolve('ok'))
          child.once('error', (e) => resolve(e.code ?? String(e)))
        })
      } catch (e) {
        return Promise.resolve(e.code ?? String(e))
      }
    }),
  )
  for (const child of children) child.kill()
  const errors = {}
  for (const o of outcomes) if (o !== 'ok') errors[o] = (errors[o] ?? 0) + 1
  return c.json({
    ok: true,
    pid: process.pid,
    requested,
    started: outcomes.filter((o) => o === 'ok').length,
    errors,
    threads: pickStatus(readText('/proc/self/status'))?.Threads ?? null,
  })
})

// Holds the request open for `ms`, so concurrent calls show whether passenger
// sends them to one process or starts more.
api.get('/slow', async (c) => {
  const denied = requireSecret(c)
  if (denied) return denied
  const ms = clampInt(c.req.query('ms'), 0, 30000, 1000)
  await sleep(ms)
  return c.json({ ok: true, pid: process.pid, ms })
})

export const app = new Hono()

app.use(async (c, next) => {
  state.requests++
  state.firstRequestMs ??= round(performance.now())
  const t = performance.now()
  await next()
  c.header('server-timing', `app;dur=${round(performance.now() - t)}`)
  c.header('cache-control', 'no-store')
})

app.route('/api', api)
app.route('/', api)

app.notFound((c) => c.json({ ok: false, error: 'not found', path: c.req.path }, 404))
app.onError((error, c) => c.json({ ok: false, error: String(error), path: c.req.path }, 500))

// --- sqlite ---------------------------------------------------------------

let dbPromise = null

/** The app root is outside the public web folder, so the file lives there. */
function dbPath() {
  return process.env.DB_PATH ?? path.join(process.cwd(), 'data', 'check.db')
}

// Imported lazily, so a host whose node can't load `node:sqlite` still
// starts and can say why, instead of failing on boot.
function openDb() {
  dbPromise ??= (async () => {
    const { DatabaseSync } = await import('node:sqlite')
    mkdirSync(path.dirname(dbPath()), { recursive: true })
    const db = new DatabaseSync(dbPath())
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS writes (id INTEGER PRIMARY KEY, at TEXT NOT NULL, pid INTEGER NOT NULL, payload TEXT);
      CREATE TABLE IF NOT EXISTS ticks (id INTEGER PRIMARY KEY, at TEXT NOT NULL, pid INTEGER NOT NULL, uptime_s REAL NOT NULL, cold INTEGER NOT NULL);
    `)
    return db
  })()
  dbPromise.catch(() => {
    dbPromise = null
  })
  return dbPromise
}

// --- helpers --------------------------------------------------------------

function round(n) {
  return Math.round(n * 10) / 10
}

function clampInt(raw, min, max, fallback) {
  const n = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** `/proc/self/limits` as { "Max processes": "soft / hard units", … }. */
function parseLimits(text) {
  if (!text) return null
  const out = {}
  for (const line of text.split('\n').slice(1)) {
    const m = line.match(/^(Max [a-z ]+?)\s{2,}(\S+)\s+(\S+)\s*(\S*)/)
    if (m) out[m[1]] = `${m[2]} / ${m[3]}${m[4] ? ` ${m[4]}` : ''}`
  }
  return out
}

/** The memory and thread lines of `/proc/self/status`. */
function pickStatus(text) {
  if (!text) return null
  const keep = ['VmPeak', 'VmSize', 'VmHWM', 'VmRSS', 'Threads']
  const out = {}
  for (const line of text.split('\n')) {
    const [key, value] = line.split(':')
    if (keep.includes(key)) out[key] = value.trim()
  }
  return out
}
