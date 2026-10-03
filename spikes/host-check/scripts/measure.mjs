/**
 * Measures the deployed host check from your machine. Every request opens a
 * fresh connection, like the curl timings the apps script numbers in
 * docs/architecture.md came from, and is split into dns, connect, tls, time
 * to first byte and total; `app` is the time the node app itself reports.
 *
 *   npm run measure -- probe              one request to each: static file, api, deep link
 *   npm run measure -- warm [n]           n requests in a row to the static file and to the api
 *   npm run measure -- cold [n]           restart the app n times and time each first request
 *   npm run measure -- ladder [min ...]   wait each number of minutes, then ask once: does the process survive?
 *   npm run measure -- concurrency [n]    n slow requests at once: how many processes answer?
 *   npm run measure -- limits             memory and process limits, stepping up until one fails
 *   npm run measure -- report             node, sqlite and cron ticks as the app sees them
 *
 * Settings come from .env.local (BASE_URL, CHECK_SECRET); every run also
 * appends its results to results/<command>-<time>.jsonl.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
try {
  process.loadEnvFile(path.join(root, '.env.local'))
} catch {
  // no .env.local: rely on the environment
}

const base = process.env.BASE_URL?.replace(/\/+$/, '')
if (!base) {
  console.error('set BASE_URL in .env.local (see .env.example)')
  process.exit(1)
}
const secretHeaders = { 'x-check-secret': process.env.CHECK_SECRET ?? '' }

const [command = 'probe', ...args] = process.argv.slice(2)
const resultsFile = path.join(root, 'results', `${command}-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`)

const commands = { probe, warm, cold, ladder, concurrency, limits, report }
if (!commands[command]) {
  console.error(`unknown command "${command}"; one of: ${Object.keys(commands).join(', ')}`)
  process.exit(1)
}
await commands[command](...args)

// --- commands -------------------------------------------------------------

async function probe() {
  for (const [label, url] of [
    ['static', `${base}/probe.txt`],
    ['page', `${base}/`],
    ['api', `${base}/api/health`],
    // with an spa fallback in the docroot's .htaccess, a deep link must get
    // index.html while an unknown /api path must still reach node (a json 404)
    ['deep link', `${base}/some/deep/link`],
    ['api 404', `${base}/api/does-not-exist`],
  ]) {
    const r = await timedGet(url)
    console.log(`${label.padEnd(10)} ${r.status} ${String(r.headers['content-type'] ?? '').padEnd(32)} ${phases(r)}`)
    save({ label, url, ...summary(r) })
  }
}

async function warm(n = '20') {
  const count = Number(n)
  for (const [label, url] of [
    ['static', `${base}/probe.txt`],
    ['api', `${base}/api/health`],
  ]) {
    const runs = []
    for (let i = 0; i < count; i++) {
      const r = await timedGet(url)
      runs.push(r)
      save({ label, i, ...summary(r) })
    }
    const pids = new Set(runs.map((r) => json(r)?.pid).filter(Boolean))
    console.log(`${label.padEnd(7)} first ${phases(runs[0])}`)
    console.log(`${label.padEnd(7)} rest  ttfb ${stats(runs.slice(1).map((r) => r.ms.ttfb))}  total ${stats(runs.slice(1).map((r) => r.ms.total))}${pids.size ? `  pids ${[...pids].join(',')}` : ''}`)
  }
}

async function cold(n = '5') {
  for (let i = 0; i < Number(n); i++) {
    execFileSync('sh', [path.join(root, 'scripts', 'deploy.sh'), '--restart-only'], { stdio: 'ignore' })
    // passenger checks restart.txt at most every 10 s or so by default
    await sleep(12_000)
    const r = await timedGet(`${base}/api/health`)
    const body = json(r)
    console.log(`restart ${i + 1}: ${body?.cold ? 'cold' : 'NOT cold'} pid ${body?.pid} boot ${body?.loadedMs} ms  ${phases(r)}`)
    save({ i, cold: body?.cold, pid: body?.pid, loadedMs: body?.loadedMs, firstRequestMs: body?.firstRequestMs, ...summary(r) })
    // and one warm request right after, on the same process
    const w = await timedGet(`${base}/api/health`)
    console.log(`  then warm: ${phases(w)}`)
    save({ i, warmAfter: true, ...summary(w) })
  }
}

async function ladder(...minutes) {
  const waits = (minutes.length ? minutes : ['1', '2', '5', '10', '15', '20', '30', '45', '60']).map(Number)
  const total = waits.reduce((a, b) => a + b, 0)
  console.log(`idle ladder: ${waits.join(', ')} min, about ${Math.round(total / 6) / 10} h in all. is the per-minute cron on or off? note it.`)
  let previous = json(await timedGet(`${base}/api/health`))
  console.log(`start: pid ${previous?.pid}, up ${previous?.uptimeS} s`)
  for (const wait of waits) {
    await sleep(wait * 60_000)
    const r = await timedGet(`${base}/api/health`)
    const body = json(r)
    const same = body?.pid === previous?.pid && body?.uptimeS > previous?.uptimeS
    console.log(`after ${String(wait).padStart(2)} min idle: ${same ? 'same process' : 'NEW process'} (pid ${body?.pid}, up ${body?.uptimeS} s)  ${phases(r)}`)
    save({ idleMin: wait, sameProcess: same, pid: body?.pid, uptimeS: body?.uptimeS, cold: body?.cold, ...summary(r) })
    previous = body
  }
}

async function concurrency(n = '10') {
  const t0 = performance.now()
  const runs = await Promise.all(Array.from({ length: Number(n) }, () => timedGet(`${base}/api/slow?ms=2000`, secretHeaders)))
  const elapsed = Math.round(performance.now() - t0)
  const pids = runs.map((r) => json(r)?.pid ?? `http ${r.status}`)
  const counts = Object.entries(Object.groupBy(pids, (p) => p)).map(([p, list]) => `${p}×${list.length}`)
  console.log(`${n} requests of 2 s each, at once: all done in ${elapsed} ms; answered by ${counts.join(', ')}`)
  console.log(`total per request: ${stats(runs.map((r) => r.ms.total))}`)
  save({ n: Number(n), elapsedMs: elapsed, pids })
}

async function limits() {
  console.log('memory: allocating more each time until it fails or the process dies')
  let before = json(await timedGet(`${base}/api/health`))
  for (const mb of [64, 128, 256, 384, 512, 768, 1024, 1536, 2048]) {
    const r = await timedGet(`${base}/api/mem?mb=${mb}`, secretHeaders).catch((e) => ({ error: String(e) }))
    const body = json(r)
    const after = json(await timedGet(`${base}/api/health`))
    const died = after?.pid !== before?.pid
    console.log(`  ${String(mb).padStart(4)} MB: ${r.error ?? `http ${r.status}`} allocated ${body?.allocatedMb ?? '?'} MB, rss ${body?.rssMb ?? '?'} MB${body?.error ? `, ${body.error}` : ''}${died ? ', process was replaced' : ''}`)
    save({ probe: 'mem', mb, status: r.status, error: r.error, body, processReplaced: died })
    before = after
    if (r.error || !body?.ok || died) break
  }

  console.log('processes: starting more children at once until some fail')
  for (const n of [5, 10, 20, 40, 80, 160, 320]) {
    const r = await timedGet(`${base}/api/procs?n=${n}`, secretHeaders).catch((e) => ({ error: String(e) }))
    const body = json(r)
    console.log(`  ${String(n).padStart(3)}: ${r.error ?? `http ${r.status}`} started ${body?.started ?? '?'}, errors ${JSON.stringify(body?.errors ?? {})}, threads ${body?.threads ?? '?'}`)
    save({ probe: 'procs', n, status: r.status, error: r.error, body })
    if (r.error || !body?.ok || body.started < n) break
    // let the children from this round exit before the next
    await sleep(6_000)
  }
}

async function report() {
  for (const endpoint of ['env', 'sqlite', 'ticks']) {
    const r = await timedGet(`${base}/api/${endpoint}?limit=2000`, secretHeaders)
    const body = json(r) ?? r.body
    if (endpoint === 'ticks' && body?.rows) {
      const { rows, ...rest } = body
      console.log(`--- ${endpoint}`, JSON.stringify({ ...rest, lastRows: rows.slice(-5) }, null, 2))
    } else {
      console.log(`--- ${endpoint}`, JSON.stringify(body, null, 2))
    }
    save({ endpoint, status: r.status, body })
  }
}

// --- http -----------------------------------------------------------------

/**
 * GET over a new connection (no keep-alive agent), timing each phase in ms
 * from the start of the request.
 */
function timedGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const t0 = performance.now()
    const at = () => Math.round(performance.now() - t0)
    const ms = {}
    const req = (u.protocol === 'https:' ? https : http).request(u, { headers, agent: false, timeout: 120_000 }, (res) => {
      ms.ttfb = at()
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        ms.total = at()
        const app = /app;dur=([\d.]+)/.exec(res.headers['server-timing'] ?? '')?.[1]
        if (app) ms.app = Number(app)
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'), ms })
      })
    })
    req.on('socket', (socket) => {
      socket.once('lookup', () => (ms.dns = at()))
      socket.once('connect', () => (ms.connect = at()))
      socket.once('secureConnect', () => (ms.tls = at()))
    })
    req.on('timeout', () => req.destroy(new Error(`timed out after 120 s: ${url}`)))
    req.on('error', reject)
    req.end()
  })
}

function json(r) {
  try {
    return JSON.parse(r.body)
  } catch {
    return null
  }
}

function phases(r) {
  const { dns, connect, tls, ttfb, total, app } = r.ms
  return `dns ${dns ?? '-'}  connect ${connect ?? '-'}  tls ${tls ?? '-'}  ttfb ${ttfb}  total ${total} ms${app !== undefined ? `  (app ${app} ms)` : ''}`
}

function summary(r) {
  return { status: r.status, ms: r.ms, at: new Date().toISOString() }
}

function stats(values) {
  if (!values.length) return '-'
  const s = [...values].sort((a, b) => a - b)
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]
  return `min ${s[0]} median ${q(0.5)} p90 ${q(0.9)} max ${s.at(-1)} ms`
}

function save(record) {
  mkdirSync(path.dirname(resultsFile), { recursive: true })
  appendFileSync(resultsFile, `${JSON.stringify(record)}\n`)
}
