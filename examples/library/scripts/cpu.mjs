/**
 * Measures what each kind of request costs the deployed example app in cpu
 * time, which a worker can't time itself: it follows the worker's logs with
 * `wrangler tail` while sending the requests, and prints what cloudflare
 * recorded for each. The free plan allows 10 ms of cpu per request.
 *
 *   BASE_URL=https://….workers.dev SESSION=pms_… node scripts/cpu.mjs [times]
 *
 * SESSION is the session token of an admin. A sign-in can't be scripted (it
 * needs a person at google), so its cost is measured with a token that names
 * one of google's real keys and carries a made-up signature: the keys are
 * fetched and imported and the signature checked, as for a real one, and the
 * answer is a 401.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'

const base = process.env.BASE_URL?.replace(/\/$/, '')
const session = process.env.SESSION
const times = Number(process.argv[2] ?? 5)
if (!base || !session) {
  console.error('set BASE_URL and SESSION')
  process.exit(1)
}

const events = []
const tail = spawn('npx', ['wrangler', 'tail', '--format', 'json'], { stdio: ['ignore', 'pipe', 'inherit'] })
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// whatever goes wrong, the log follower mustn't be left running
process.on('exit', () => tail.kill())
process.on('uncaughtException', (error) => {
  console.error(error)
  process.exit(1)
})
await sleep(6000)

/** fetch, tried again when the connection couldn't be made (nothing was sent, so nothing happens twice). */
async function reach(url, options, attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, options)
    } catch (error) {
      if (attempt === attempts || error.cause?.code !== 'UND_ERR_CONNECT_TIMEOUT') throw error
    }
  }
}

const sent = []
async function send(label, method, path, { token, body, headers = {} } = {}) {
  // each request is told apart in the logs by a query of its own
  const mark = randomBytes(6).toString('hex')
  const response = await reach(`${base}/api/v1${path}${path.includes('?') ? '&' : '?'}m=${mark}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  // an mcp answer may come as a stream of events rather than json
  const json = await response.json().catch(() => null)
  // the log stream drops events when requests come quickly
  await sleep(700)
  sent.push({ label, mark, status: response.status, timing: response.headers.get('server-timing') ?? '' })
  return json
}

/** An mcp request, as a client of the 2025 protocol sends it: each one stands alone. */
const mcp = (label, token, method, params) =>
  send(label, 'POST', '/mcp', {
    token,
    body: { jsonrpc: '2.0', id: 1, method, params },
    headers: { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
  })

const b64 = (value) => Buffer.from(value).toString('base64url')
const { keys } = await (await reach('https://www.googleapis.com/oauth2/v3/certs')).json()
const forged = [
  b64(JSON.stringify({ alg: 'RS256', kid: keys[0].kid, typ: 'JWT' })),
  b64(JSON.stringify({ iss: 'https://accounts.google.com', email: 'nobody@example.com', exp: 9999999999 })),
  randomBytes(256).toString('base64url'),
].join('.')

const made = await send('POST /tokens', 'POST', '/tokens', { token: session, body: { name: `measure ${Date.now()}`, scope: 'read' } })

for (let i = 0; i < times; i++) {
  await send('GET /health', 'GET', '/health')
  await send('POST /session (keys imported, signature checked, refused)', 'POST', '/session', { body: { credential: forged } })
  await send('GET /books (1000 rows)', 'GET', '/books')
  await send('GET /books/:id', 'GET', '/books/BK-00500')
  await send('GET /overview (1000 rows read and counted)', 'GET', '/overview')
  await send('GET /notes (signed in)', 'GET', '/notes', { token: session })
  await send('GET /notes (access token)', 'GET', '/notes', { token: made.token })
  const created = await send('POST /books', 'POST', '/books', { token: session, body: { title: `Measured ${Date.now()}`, author: 'Some Author', year: 2026, languages: ['English'] } })
  await send('PATCH /books/:id', 'PATCH', `/books/${created.row.id}`, { token: session, body: { rev: 1, borrowed: true, loanDate: '2026-10-02' } })
  await send('DELETE /books/:id', 'DELETE', `/books/${created.row.id}`, { token: session })
  await send('GET /history (100 entries)', 'GET', '/history', { token: session })
  await mcp('POST /mcp tools/list', made.token, 'tools/list', {})
  await mcp('POST /mcp books_list (100 rows)', made.token, 'tools/call', { name: 'books_list', arguments: { limit: 100 } })
}
await send('DELETE /tokens/:id', 'DELETE', `/tokens/${made.id}`, { token: session })

await sleep(8000)
tail.kill()

console.log(`${events.length} events logged for ${sent.length} requests`)
const labels = [...new Set(sent.map((request) => request.label))]
const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]
const report = {}
for (const label of labels) {
  const requests = sent.filter((request) => request.label === label)
  const logged = requests.map((request) => events.find((event) => event.event?.request?.url?.includes(`m=${request.mark}`))).filter(Boolean)
  const cpu = logged.map((event) => event.cpuTime)
  report[label] = {
    status: requests[0].status,
    logged: `${logged.length}/${requests.length}`,
    'cpu ms (median)': cpu.length ? median(cpu) : '?',
    'cpu ms (max)': cpu.length ? Math.max(...cpu) : '?',
    outcomes: [...new Set(logged.map((event) => event.outcome))].join(', '),
    rows: /desc="([^"]*)"/.exec(requests[0].timing)?.[1] ?? '',
  }
}
console.table(report)
process.exit(0)
