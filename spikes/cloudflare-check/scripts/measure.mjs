/**
 * Measures the deployed cloudflare check from your machine. Every request
 * opens a fresh connection, like the curl timings the apps script numbers in
 * docs/architecture.md came from, and is split into dns, connect, tls, time
 * to first byte and total; `app` is the worker's wall time including the
 * database and `sql` what d1 reports for the queries.
 *
 *   npm run measure -- probe              one request to the health check
 *   npm run measure -- seed [rows]        empty the database and fill it with rows (default 1000)
 *   npm run measure -- warm [n]           n requests in a row to each: health, one row, the whole table, a save
 *   npm run measure -- compare [rows]     send a sheet of that many rows to be compared with the database
 *   npm run measure -- cpu [rows]         the same requests while reading the worker's logs: cpu time and outcome of each
 *   npm run measure -- ticks              the per-minute trigger's runs and the gaps between them
 *
 * `rows` must be what the database was last seeded with. Settings come from
 * .env.local (BASE_URL, CHECK_SECRET); every run also appends its results to
 * results/<command>-<time>.jsonl.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { DATA_COLUMNS, rowId, seedRow, threeWay } from '../src/shared.js'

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

const commands = { probe, seed, warm, compare, cpu, ticks }
if (!commands[command]) {
  console.error(`unknown command "${command}"; one of: ${Object.keys(commands).join(', ')}`)
  process.exit(1)
}
await commands[command](...args)

// --- commands -------------------------------------------------------------

async function probe() {
  const r = await timed('GET', `${base}/health`)
  console.log(`health  ${r.status}  ${phases(r)}  ${r.body.slice(0, 120)}`)
  save({ label: 'health', ...summary(r) })
}

async function seed(rows = '1000') {
  const total = Number(rows)
  const chunk = 250
  let r = await timed('POST', `${base}/reset`, secretHeaders)
  console.log(`reset  ${r.status}  ${phases(r)}`)
  if (r.status !== 200) return console.log(r.body)
  let written = 0
  for (let from = 0; from < total; from += chunk) {
    const count = Math.min(chunk, total - from)
    r = await timed('POST', `${base}/seed?from=${from}&count=${count}`, secretHeaders)
    const body = json(r)
    written += body?.d1?.rowsWritten ?? 0
    console.log(`seed ${from}+${count}  ${r.status}  ${phases(r)}`)
    save({ label: 'seed', from, count, ...summary(r), d1: body?.d1 })
    if (r.status !== 200) return console.log(r.body)
  }
  console.log(`seeded ${total} rows (and their snapshot); d1 counted ${written} rows written`)
}

async function warm(n = '10') {
  const requests = [
    ['health', 'GET', '/health'],
    ['one row', 'GET', `/read-one?id=${rowId(3)}`],
    ['whole table', 'GET', '/read-all'],
    ['save', 'POST', `/write?id=${rowId(3)}`],
  ]
  for (const [label, method, url] of requests) {
    const ttfb = []
    const total = []
    const app = []
    let last
    for (let i = 0; i < Number(n); i++) {
      const r = await timed(method, base + url, secretHeaders)
      if (r.status !== 200) return console.log(`${label}  ${r.status}  ${r.body.slice(0, 200)}`)
      ttfb.push(r.ms.ttfb)
      total.push(r.ms.total)
      if (r.ms.app !== undefined) app.push(r.ms.app)
      last = r
      save({ label, ...summary(r), d1: json(r)?.d1 })
    }
    console.log(`--- ${label} (${n} requests, ${last.body.length} bytes)`)
    console.log(`ttfb   ${stats(ttfb)}`)
    console.log(`total  ${stats(total)}`)
    if (app.length) console.log(`app    ${stats(app)}`)
    const d1 = json(last)?.d1
    if (d1) console.log(`d1     ${JSON.stringify(d1)}`)
  }
}

async function compare(rows = '1000') {
  const values = editedSheet(Number(rows))
  const body = JSON.stringify({ values })

  // the same comparison in node, as a rough idea of the cpu it costs
  const dbRows = Array.from({ length: Number(rows) }, (_, i) => rowObject(i))
  const t0 = performance.now()
  for (let i = 0; i < 20; i++) threeWay(JSON.parse(body).values, dbRows, dbRows)
  const localMs = round((performance.now() - t0) / 20)

  const r = await timed('POST', `${base}/compare`, secretHeaders, body)
  const answer = json(r)
  console.log(`compare ${rows} rows (${Math.round(body.length / 1024)} KB sheet)  ${r.status}  ${phases(r)}`)
  console.log(answer ? JSON.stringify(answer) : r.body.slice(0, 300))
  console.log(`the same parse and comparison in node here: ${localMs} ms`)
  save({ label: 'compare', rows: Number(rows), sheetBytes: body.length, localMs, ...summary(r), answer })
}

/**
 * Follows the worker's logs with `wrangler tail` while sending one request of
 * each kind, and prints what cloudflare recorded for each: cpu time, wall
 * time and the outcome (`exceededCpu` is the free plan's limit being hit).
 */
async function cpu(rows = '1000') {
  const events = []
  const tail = spawn('npx', ['wrangler', 'tail', '--format', 'json'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
  let buffer = ''
  tail.stdout.on('data', (chunk) => {
    buffer += chunk
    // events arrive as json objects, one after another, possibly pretty-printed
    let depth = 0
    let start = -1
    let inString = false
    for (let i = 0; i < buffer.length; i++) {
      const ch = buffer[i]
      if (inString) {
        if (ch === '\\') i++
        else if (ch === '"') inString = false
      } else if (ch === '"') inString = true
      else if (ch === '{') {
        if (depth++ === 0) start = i
      } else if (ch === '}' && --depth === 0) {
        try {
          events.push(JSON.parse(buffer.slice(start, i + 1)))
        } catch {
          // not an event
        }
        buffer = buffer.slice(i + 1)
        i = -1
      }
    }
  })
  console.log('connecting to the worker\'s logs…')
  await sleep(8_000)

  const tag = `run${Date.now()}`
  const sheet = JSON.stringify({ values: editedSheet(Number(rows)) })
  const requests = [
    ['health', 'GET', '/health'],
    ['one row', 'GET', `/read-one?id=${rowId(3)}`],
    ['whole table', 'GET', '/read-all'],
    ['save', 'POST', `/write?id=${rowId(3)}`],
    [`compare ${rows}`, 'POST', '/compare', sheet],
  ]
  for (let round = 0; round < 3; round++) {
    for (const [label, method, url, body] of requests) {
      const sep = url.includes('?') ? '&' : '?'
      const r = await timed(method, `${base}${url}${sep}tag=${tag}-${round}-${encodeURIComponent(label)}`, secretHeaders, body)
      if (r.status !== 200) console.log(`${label}  ${r.status}  ${r.body.slice(0, 200)}`)
    }
  }
  await sleep(8_000)
  tail.kill()

  const mine = events.filter((e) => e.event?.request?.url?.includes(tag))
  if (!mine.length) {
    console.log(`no log events arrived (${events.length} events in all); is wrangler logged in?`)
    return
  }
  for (const [label] of requests) {
    const of = mine.filter((e) => decodeURIComponent(e.event.request.url).endsWith(label))
    const line = of.map((e) => `${e.cpuTime ?? '?'} ms cpu / ${e.wallTime ?? '?'} ms wall${e.outcome === 'ok' ? '' : ` (${e.outcome})`}`).join(',  ')
    console.log(`${label.padEnd(14)} ${line}`)
    save({ label, events: of.map(({ outcome, cpuTime, wallTime, eventTimestamp }) => ({ outcome, cpuTime, wallTime, eventTimestamp })) })
  }
}

async function ticks() {
  const r = await timed('GET', `${base}/ticks`, secretHeaders)
  const body = json(r)
  if (!body?.rows) return console.log(r.status, r.body.slice(0, 300))
  if (!body.rows.length) return console.log('no runs recorded yet')
  const times = body.rows.map((t) => Date.parse(t.scheduled)).sort((a, b) => a - b)
  const gaps = times.slice(1).map((t, i) => Math.round((t - times[i]) / 1000))
  const late = body.rows.map((t) => Date.parse(t.ran) - Date.parse(t.scheduled))
  console.log(`${body.rows.length} runs, from ${new Date(times[0]).toISOString()} to ${new Date(times.at(-1)).toISOString()}`)
  console.log(`gaps between runs (s): ${stats(gaps).replace(/ ms$/, '')}`)
  console.log(`started after the scheduled time by: ${stats(late)}`)
  save({ label: 'ticks', count: body.rows.length, gaps, late })
}

// --- the sheet --------------------------------------------------------------

/**
 * The seeded data as the sheets api would return it, after someone edited it:
 * one cell changed in every 50th row, every 100th row deleted, and one new row
 * without an id per 100.
 */
function editedSheet(rows) {
  const values = [['id', ...DATA_COLUMNS]]
  for (let i = 0; i < rows; i++) {
    if (i % 100 === 99) continue
    const row = seedRow(i)
    if (i % 50 === 0) row[5] = `edited in the sheet ${i}`
    values.push(row)
  }
  for (let i = 0; i < rows / 100; i++) values.push(['', ...DATA_COLUMNS.map((_, k) => `new ${i}.${k}`)])
  return values
}

function rowObject(i) {
  const [id, ...cells] = seedRow(i)
  return Object.fromEntries([['id', id], ...cells.map((value, k) => [DATA_COLUMNS[k], value])])
}

// --- http -----------------------------------------------------------------

/**
 * A request over a new connection (no keep-alive agent), timing each phase in
 * ms from the start of the request.
 */
function timed(method, url, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const t0 = performance.now()
    const at = () => Math.round(performance.now() - t0)
    const ms = {}
    const options = { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, agent: false, timeout: 120_000 }
    const req = (u.protocol === 'https:' ? https : http).request(u, options, (res) => {
      ms.ttfb = at()
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        ms.total = at()
        const timing = res.headers['server-timing'] ?? ''
        const app = /app;dur=([\d.]+)/.exec(timing)?.[1]
        const sql = /sql;dur=([\d.]+)/.exec(timing)?.[1]
        if (app) ms.app = Number(app)
        if (sql) ms.sql = Number(sql)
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
    req.end(body)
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
  const { dns, connect, tls, ttfb, total, app, sql } = r.ms
  const inside = app !== undefined ? `  (app ${app} ms${sql !== undefined ? `, sql ${sql} ms` : ''})` : ''
  return `dns ${dns ?? '-'}  connect ${connect ?? '-'}  tls ${tls ?? '-'}  ttfb ${ttfb}  total ${total} ms${inside}`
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

function round(n) {
  return Math.round(n * 100) / 100
}

function save(record) {
  mkdirSync(path.dirname(resultsFile), { recursive: true })
  appendFileSync(resultsFile, `${JSON.stringify(record)}\n`)
}
