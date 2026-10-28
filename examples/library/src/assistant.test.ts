/**
 * The example app as an ai assistant or another tool sees it: the openapi
 * description, the mcp endpoint reached by a real mcp client with an access
 * token, lists a page at a time, and each token's limits.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { d1, migrate } from '@lndrstrll/pomuku-server'
import { testD1, testGoogle } from '@lndrstrll/pomuku-server/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { schema } from './schema.js'
import { library } from './worker.js'

const ADMIN = 'ada@example.com'
const BASE = 'https://api.example/api/v1'

let env: { DB: D1Database; GOOGLE_CLIENT_ID: string; ADMIN_EMAILS: string }
let google: Awaited<ReturnType<typeof testGoogle>>
let dispose: () => Promise<void>
let clock = new Date('2026-10-02T10:00:00Z')
const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext

let app: ReturnType<typeof library>
let admin: string
let writer: string
let reader: string

const fetchApp = (input: string | URL | Request, init?: RequestInit) => Promise.resolve(app.fetch(new Request(input, init), env, context))

async function call(method: string, path: string, options: { token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {}
  if (options.token) headers.authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetchApp(`${BASE}${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) })
  return { response, status: response.status, json: (await response.json()) as any }
}

/** An mcp client, as an assistant would run it, connected with a bearer token. */
async function assistant(token?: string) {
  const client = new Client({ name: 'test-assistant', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: token ? { headers: { authorization: `Bearer ${token}` } } : undefined,
    fetch: fetchApp,
  })
  await client.connect(transport)
  return client
}

async function tool(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { type: string; text: string }[] }
  const text = result.content[0]!.text
  return { error: result.isError ? text : null, value: result.isError ? null : (JSON.parse(text) as any) }
}

beforeAll(async () => {
  const database = await testD1()
  dispose = database.dispose
  google = await testGoogle()
  env = { DB: database.binding, GOOGLE_CLIENT_ID: google.clientId, ADMIN_EMAILS: ADMIN }
  await migrate(d1(env.DB), schema)
  app = library({ verifyGoogleToken: google.verify, now: () => clock, sheets: () => null })
  const { json } = await call('POST', '/session', { body: { credential: await google.sign({ email: ADMIN, name: 'Ada' }) } })
  admin = json.token
  writer = (await call('POST', '/tokens', { token: admin, body: { name: 'assistant', scope: 'write' } })).json.token
  reader = (await call('POST', '/tokens', { token: admin, body: { name: 'reader', scope: 'read' } })).json.token
  for (const [title, author, year] of [
    ['Emma', 'Jane Austen', 1815],
    ['Persuasion', 'Jane Austen', 1817],
    ['1984', 'George Orwell', 1949],
    ['Ulysses', 'James Joyce', 1922],
    ['Dubliners', 'James Joyce', 1914],
  ] as const) {
    await call('POST', '/books', { token: admin, body: { title, author, year } })
  }
})
afterAll(() => dispose())

describe('the openapi description', () => {
  it("describes every table's routes and rows from the schema, and names the app's own endpoints", async () => {
    const { status, json } = await call('GET', '/openapi.json')
    expect(status).toBe(200)
    expect(json.openapi).toBe('3.1.0')
    expect(json.info).toMatchObject({ title: 'pomuku-example-library', version: '0.0.0' })
    expect(json.servers).toEqual([{ url: BASE }])
    expect(Object.keys(json.paths)).toEqual(expect.arrayContaining(['/books', '/books/{id}', '/notes', '/notes/{id}', '/history', '/mcp', '/overview']))
    expect(Object.keys(json.paths['/books/{id}'])).toEqual(['get', 'patch', 'delete'])
    // the catalog is public to read, written by members
    expect(json.paths['/books'].get.security).toEqual([{}, { bearer: [] }])
    expect(json.paths['/books'].post.security).toEqual([{ bearer: [] }])
    expect(json.paths['/notes'].get.security).toEqual([{ bearer: [] }])
    expect(json.paths['/overview'].get.summary).toBe("an endpoint of the app's own")

    const { Books: Book, BooksInput: BookInput, BooksPatch: BookPatch } = json.components.schemas
    expect(Book.required).toEqual(['id', 'rev', 'updatedAt'])
    expect(Book.properties.title).toEqual({ type: 'string', description: `the sheet's "Title" column` })
    expect(Book.properties.year.type).toEqual(['integer', 'null'])
    expect(Book.properties.loanDate).toMatchObject({ type: ['string', 'null'], format: 'date' })
    expect(Book.properties.languages.items).toEqual({ type: 'string', enum: ['English', 'Italian', 'Spanish'] })
    expect(BookInput.required).toEqual(['title'])
    expect(BookPatch.properties.rev.type).toBe('integer')
    expect(BookPatch.required).toBeUndefined()
  })
})

describe('a list a page at a time', () => {
  it('pages through a table in id order, each page starting after the last id of the one before', async () => {
    const first = await call('GET', '/books?limit=2')
    expect(first.json.rows.map((row: any) => row.id)).toEqual(['AUS-EMM-1815', 'AUS-PER-1817'])
    const second = await call('GET', `/books?limit=2&after=${first.json.next}`)
    expect(second.json.rows.map((row: any) => row.id)).toEqual(['JOY-DUB-1914', 'JOY-ULY-1922'])
    const last = await call('GET', `/books?limit=2&after=${second.json.next}`)
    expect(last.json).toEqual({ ok: true, rows: [expect.objectContaining({ id: 'ORW-198-1949' })], next: null })
    expect((await call('GET', '/books?limit=500')).status).toBe(400)
    // without a limit, every row, as the web app reads it
    expect((await call('GET', '/books')).json.rows).toHaveLength(5)
  })
})

describe('the mcp endpoint', () => {
  it("offers a write token each member table's reads and writes, and the history", async () => {
    const client = await assistant(writer)
    expect(client.getServerVersion()).toMatchObject({ name: 'pomuku-example-library', version: '0.0.0' })
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual([
      'books_list', 'books_get', 'books_create', 'books_update', 'books_delete',
      'notes_list', 'notes_get', 'notes_create', 'notes_update', 'notes_delete',
      'history_list',
    ])
    const create = tools.find((t) => t.name === 'books_create')!
    expect(create.inputSchema).toMatchObject({ type: 'object', required: ['title'], properties: { title: { type: 'string' } } })
    expect(tools.find((t) => t.name === 'books_delete')!.annotations).toMatchObject({ destructiveHint: true })
    expect(tools.find((t) => t.name === 'books_list')!.annotations).toMatchObject({ readOnlyHint: true })
    await client.close()
  })

  it('offers a read token the reads only, and refuses an assistant without a token', async () => {
    const client = await assistant(reader)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual(['books_list', 'books_get', 'notes_list', 'notes_get', 'history_list'])
    await expect(client.callTool({ name: 'books_create', arguments: { title: 'x' } })).rejects.toThrow('Tool books_create not found')
    await client.close()

    await expect(assistant()).rejects.toThrow()
    const nobody = await fetchApp(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(nobody.status).toBe(401)
    expect(nobody.headers.get('www-authenticate')).toBe('Bearer')
  })

  it('lists a page at a time, and narrows a list to the rows whose fields equal the values given', async () => {
    const client = await assistant(reader)
    const first = await tool(client, 'books_list', { limit: 3 })
    expect(first.value.rows.map((row: any) => row.id)).toEqual(['AUS-EMM-1815', 'AUS-PER-1817', 'JOY-DUB-1914'])
    const rest = await tool(client, 'books_list', { limit: 3, after: first.value.next })
    expect([rest.value.rows.length, rest.value.next]).toEqual([2, null])

    const austen = await tool(client, 'books_list', { where: { author: 'Jane Austen' } })
    expect(austen.value.rows.map((row: any) => row.title)).toEqual(['Emma', 'Persuasion'])
    expect((await tool(client, 'books_list', { where: { year: 1922 } })).value.rows[0].title).toBe('Ulysses')
    expect((await tool(client, 'books_list', { where: { borrowed: null } })).value.rows).toHaveLength(5)
    expect((await tool(client, 'books_list', { where: { languages: ['English'] } })).error).toMatch(/^422: languages is a list or json field/)
    expect((await tool(client, 'books_list', { where: { shelf: 3 } })).error).toMatch(/^422: shelf is not a field/)
    expect((await tool(client, 'books_list', { limit: 1000 })).error).toMatch(/^422: limit must be/)

    expect((await tool(client, 'books_get', { id: 'JOY-ULY-1922' })).value.row).toMatchObject({ title: 'Ulysses', rev: 1 })
    expect((await tool(client, 'books_get', { id: 'NOPE' })).error).toBe('404: no books row with id NOPE')
    await client.close()
  })

  it("writes as the rest routes do, logged in history under the token's name, and says what's wrong with a row that doesn't validate", async () => {
    const client = await assistant(writer)
    const made = await tool(client, 'books_create', { title: 'Middlemarch', author: 'George Eliot', year: 1871, languages: ['English'] })
    expect(made.value.row).toMatchObject({ id: 'ELI-MID-1871', rev: 1, title: 'Middlemarch' })
    const changed = await tool(client, 'books_update', { id: 'ELI-MID-1871', rev: 1, borrowed: true })
    expect(changed.value.row).toMatchObject({ rev: 2, borrowed: true })
    expect((await tool(client, 'books_update', { id: 'ELI-MID-1871', rev: 1, borrowed: false })).error).toMatch(/^409: this row has changed/)

    const bad = await tool(client, 'books_create', { author: 'Nobody', year: 'soon' })
    expect(bad.error).toBe('422: title is required; year must be a whole number [{"field":"title","message":"is required"},{"field":"year","message":"must be a whole number"}]')

    const { entries } = (await call('GET', '/history?limit=2', { token: admin })).json
    expect(entries.map((e: any) => [e.actor, e.actorKind, e.action, e.entityId])).toEqual([
      ['assistant', 'token', 'update', 'ELI-MID-1871'],
      ['assistant', 'token', 'create', 'ELI-MID-1871'],
    ])
    const history = await tool(client, 'history_list', { limit: 1 })
    expect(history.value.entries[0]).toMatchObject({ actor: 'assistant', changes: 'borrowed:  → true' })
    await client.close()
  })

  it('removes a row only once asked again with confirm: true', async () => {
    const client = await assistant(writer)
    const asked = await tool(client, 'books_delete', { id: 'ELI-MID-1871' })
    expect(asked.value).toMatchObject({ removed: false, row: { id: 'ELI-MID-1871', rev: 2 } })
    expect(asked.value.message).toContain('confirm: true')
    expect((await call('GET', '/books/ELI-MID-1871')).status).toBe(200)

    expect((await tool(client, 'books_delete', { id: 'ELI-MID-1871', rev: 1, confirm: true })).error).toMatch(/^409/)
    expect((await tool(client, 'books_delete', { id: 'ELI-MID-1871', rev: 2, confirm: true })).value).toEqual({ removed: true, id: 'ELI-MID-1871' })
    expect((await call('GET', '/books/ELI-MID-1871')).status).toBe(404)
    const [entry] = (await call('GET', '/history?limit=1', { token: admin })).json.entries
    expect([entry.actor, entry.action]).toEqual(['assistant', 'delete'])
    await client.close()
  })

  it('answers a client of the older, 2025 protocol too, without a session', async () => {
    const post = (body: unknown) =>
      fetchApp(`${BASE}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${reader}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify(body),
      })
    const started = await post({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } },
    })
    expect(started.status).toBe(200)
    const listed = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    expect(listed.status).toBe(200)
    expect(await listed.text()).toContain('books_list')
  })
})

describe("an access token's limits", () => {
  let limited: ReturnType<typeof library>
  let token: string
  const limitedCall = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { authorization: `Bearer ${token}` }
    if (body !== undefined) headers['content-type'] = 'application/json'
    const response = await limited.fetch(new Request(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, context)
    return { response, status: response.status, json: (await response.json()) as any }
  }

  beforeAll(async () => {
    limited = library({ verifyGoogleToken: google.verify, now: () => clock, sheets: () => null, limits: { requestsPerMinute: 3, rowsWrittenPerDay: 8 } })
    token = (await call('POST', '/tokens', { token: admin, body: { name: 'busy', scope: 'write' } })).json.token
  })

  it('holds a token to its requests per minute, and lets it go on the next minute', async () => {
    clock = new Date('2026-10-02T10:05:00Z')
    for (let i = 0; i < 3; i++) expect((await limitedCall('GET', '/notes')).status).toBe(200)
    const over = await limitedCall('GET', '/notes')
    expect(over.status).toBe(429)
    expect(over.json.error).toBe('this access token has made its 3 requests for this minute; wait a moment')
    expect(over.response.headers.get('retry-after')).toBe('60')
    // a person signed in isn't held to it
    expect((await call('GET', '/notes', { token: admin })).status).toBe(200)
    clock = new Date('2026-10-02T10:06:00Z')
    expect((await limitedCall('GET', '/notes')).status).toBe(200)
  })

  it("refuses a token's writes once it has written its rows for the day, goes on reading, and writes again the next day", async () => {
    clock = new Date('2026-10-02T23:00:00Z')
    // a note is 3 rows (itself, its history entry, its outbox entry) and the count 1 more
    const first = await limitedCall('POST', '/notes', { bookId: 'AUS-EMM-1815', text: 'one' })
    expect(first.status).toBe(201)
    expect((await limitedCall('POST', '/notes', { bookId: 'AUS-EMM-1815', text: 'two' })).status).toBe(201)
    const { results } = await env.DB.prepare("SELECT written_on, rows_written FROM tokens WHERE name = 'busy'").all()
    expect(results).toEqual([{ written_on: '2026-10-02', rows_written: expect.any(Number) }])
    expect(results[0]!.rows_written).toBeGreaterThanOrEqual(8)

    clock = new Date('2026-10-02T23:01:00Z')
    const refused = await limitedCall('POST', '/notes', { bookId: 'AUS-EMM-1815', text: 'three' })
    expect(refused.status).toBe(429)
    expect(refused.json.error).toBe('this access token has written its 8 rows for today; it can write again tomorrow (utc)')
    expect(refused.response.headers.get('retry-after')).toBe(String(59 * 60))
    expect((await limitedCall('GET', '/notes')).status).toBe(200)

    clock = new Date('2026-10-03T00:00:00Z')
    expect((await limitedCall('POST', '/notes', { bookId: 'AUS-EMM-1815', text: 'three' })).status).toBe(201)
  })
})
