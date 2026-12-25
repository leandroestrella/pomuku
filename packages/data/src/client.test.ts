/**
 * The client against the real thing: the example app's backend on a d1
 * database, reached through a `fetch` the tests can cut off, as a phone
 * losing its signal would.
 */
import { d1, migrate } from '@lndrstrll/pomuku-server'
import { testD1, testGoogle } from '@lndrstrll/pomuku-server/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { schema, type Book, type Note } from '../../../examples/library/src/schema.js'
import { library } from '../../../examples/library/src/worker.js'
import { ApiError, createClient, OutdatedDataError, TransientApiError, type QueueProblem, type StorageLike } from './index.js'

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    key: (index) => [...data.keys()][index] ?? null,
    get length() {
      return data.size
    },
  }
}

let env: { DB: Awaited<ReturnType<typeof testD1>>['binding']; GOOGLE_CLIENT_ID: string; ADMIN_EMAILS: string }
let dispose: () => Promise<void>
let app: ReturnType<typeof library>
let session: string
const context = { waitUntil() {}, passThroughOnException() {} } as never

/** What the tests do to the connection. */
const network = { offline: false, loseAnswers: 0, requests: [] as string[] }
const viaNetwork: typeof fetch = async (input, init) => {
  const request = new Request(input, init)
  network.requests.push(`${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`)
  if (network.offline) throw new TypeError('fetch failed')
  const response = await app.fetch(request, env, context)
  if (network.loseAnswers > 0) {
    network.loseAnswers--
    throw new TypeError('the connection dropped before the answer arrived')
  }
  return response
}

function client(storage: StorageLike | null = memoryStorage(), signedIn = true) {
  const made = createClient({ baseUrl: 'https://api.example', app: 'library', storage, fetch: viaNetwork, retryDelaysMs: [1, 1] })
  if (signedIn) made.signIn({ token: session, account: 'ada' })
  return made
}
const onServer = async (table: string) => (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results as any[]

beforeAll(async () => {
  const database = await testD1()
  dispose = database.dispose
  const google = await testGoogle()
  env = { DB: database.binding, GOOGLE_CLIENT_ID: google.clientId, ADMIN_EMAILS: 'ada@example.com' }
  await migrate(d1(env.DB), schema)
  app = library({ verifyGoogleToken: google.verify, sheets: () => null })
  const response = await app.fetch(
    new Request('https://api.example/api/v1/session', { method: 'POST', body: JSON.stringify({ credential: await google.sign({ email: 'ada@example.com' }) }) }),
    env,
    context,
  )
  session = ((await response.json()) as { token: string }).token
})
afterAll(() => dispose())
beforeEach(async () => {
  Object.assign(network, { offline: false, loseAnswers: 0, requests: [] })
  await env.DB.batch(['books', 'notes', 'history', 'outbox'].map((name) => env.DB.prepare(`DELETE FROM ${name}`)))
})

describe('reads', () => {
  it('keeps what it reads on the device, so the next page load shows it at once', async () => {
    const storage = memoryStorage()
    const books = client(storage).table<Book>('books')
    expect(books.peek()).toBeNull()
    await books.create({ title: 'Emma', author: 'Jane Austen', year: 1815 })
    expect(await books.list()).toHaveLength(1)

    const reloaded = client(storage).table<Book>('books')
    expect(reloaded.peek()!.map((book) => book.title)).toEqual(['Emma'])
  })

  it('answers from memory for a while, then asks again and tells whoever is showing the rows', async () => {
    let clock = 0
    const made = createClient({ baseUrl: 'https://api.example', app: 'library', storage: memoryStorage(), fetch: viaNetwork, now: () => clock, cacheMs: 30_000 })
    made.signIn({ token: session, account: 'ada' })
    const books = made.table<Book>('books')
    await books.list()
    await books.list()
    expect(network.requests).toEqual(['GET /books'])

    await env.DB.prepare("INSERT INTO books (id, title, updated_at) VALUES ('B1', 'Added elsewhere', '2026-01-01')").run()
    const seen: string[][] = []
    books.onFresh((rows) => seen.push(rows.map((row) => row.id)))
    clock = 30_001
    expect((await books.list()).map((row) => row.id)).toEqual(['B1'])
    expect(seen).toEqual([['B1']])
  })

  it('shares one request between identical reads on their way', async () => {
    const books = client().table<Book>('books')
    await Promise.all([books.list(), books.list(), books.list()])
    expect(network.requests).toEqual(['GET /books'])
  })

  it('tries a read again when the backend cannot be reached, and gives up after the last pause', async () => {
    const books = client().table<Book>('books')
    network.loseAnswers = 2
    expect(await books.list()).toEqual([])
    expect(network.requests).toHaveLength(3)

    network.offline = true
    await expect(client().table<Book>('books').list()).rejects.toBeInstanceOf(TransientApiError)
  })

  it('does not try again what the backend refused, and says when a sign-in has ended', async () => {
    const stranger = client(memoryStorage(), false)
    const refused = await stranger.table<Note>('notes').list().catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(ApiError)
    expect((refused as ApiError).status).toBe(401)
    expect(network.requests).toEqual(['GET /notes'])

    let ended = 0
    const expired = client(memoryStorage(), false)
    expired.onUnauthorized(() => ended++)
    expired.signIn({ token: 'pms_no-longer-valid', account: 'ada' })
    await expired.table<Note>('notes').list().catch(() => undefined)
    expect(ended).toBe(1)
  })

  it('finds one row in the table already read, and asks the backend only when it has to', async () => {
    const books = client().table<Book>('books')
    const emma = await books.create({ title: 'Emma', author: 'Jane Austen', year: 1815 })
    await books.list()
    network.requests.length = 0
    expect((await books.get(emma.id))!.title).toBe('Emma')
    expect(network.requests).toEqual([])

    const fresh = client().table<Book>('books')
    expect((await fresh.get(emma.id))!.title).toBe('Emma')
    expect(await fresh.get('NOPE')).toBeNull()
  })

  it("keeps an account's rows apart from the next account's, and drops them on sign-out", async () => {
    const storage = memoryStorage()
    const made = client(storage)
    await made.table<Note>('notes', { scope: 'account' }).create({ bookId: 'B1', text: "ada's" })
    await made.table<Note>('notes', { scope: 'account' }).list()
    await made.table<Book>('books').list()
    expect([...storage.data.keys()].sort()).toEqual(['library.data.table:books', 'library.data.table:notes.ada'])

    made.signOut()
    expect([...storage.data.keys()]).toEqual(['library.data.table:books'])
    expect(made.table<Note>('notes', { scope: 'account' }).peek()).toBeNull()
  })

  it("drops the account's copies of tables this page never opened, too", async () => {
    const storage = memoryStorage()
    await client(storage).table<Note>('notes', { scope: 'account' }).list()
    storage.setItem('library.data.table:notes.bob', '[]')
    storage.setItem('library.queue.ada', '[]')
    client(storage).signOut()
    expect([...storage.data.keys()].sort()).toEqual(['library.data.table:notes.bob', 'library.queue.ada'])
  })

  it('gives the next account nothing of the last, even without a sign-out or with a read still on its way', async () => {
    const storage = memoryStorage()
    const made = client(storage)
    const notes = made.table<Note>('notes', { scope: 'account' })
    await notes.create({ bookId: 'B1', text: "ada's" })
    await notes.list()
    made.signIn({ token: session, account: 'bob' })
    expect(notes.peek()).toBeNull()
    expect([...storage.data.keys()]).toEqual([])

    const onItsWay = notes.list()
    made.signOut()
    expect(await onItsWay).toHaveLength(1)
    expect(notes.peek()).toBeNull()
    expect([...storage.data.keys()]).toEqual([])
  })

  it("keeps one account's unsent saves from the next, with nowhere to keep them on the device", async () => {
    const made = client(null)
    network.offline = true
    await made.table<Note>('notes', { scope: 'account', offline: true }).create({ bookId: 'B1', text: "ada's" })
    expect(made.pending()).toHaveLength(1)
    made.signIn({ token: session, account: 'bob' })
    expect(made.pending()).toEqual([])
  })

  it('works with nowhere to keep copies', async () => {
    const books = client(null).table<Book>('books')
    await books.create({ title: 'Emma' })
    expect(await books.list()).toHaveLength(1)
    expect(client(null).table<Book>('books').peek()).toBeNull()
  })
})

describe('saves', () => {
  it('changes the copies in place, without reading the table again', async () => {
    const books = client().table<Book>('books')
    await books.list()
    const seen: number[] = []
    books.onFresh((rows) => seen.push(rows.length))
    network.requests.length = 0

    const emma = await books.create({ title: 'Emma', author: 'Jane Austen', year: 1815 })
    const changed = await books.update(emma.id, { borrowed: true }, emma.rev)
    expect(changed).toMatchObject({ borrowed: true, rev: 2 })
    expect(books.peek()).toEqual([changed])
    await books.remove(emma.id, changed.rev)
    expect(books.peek()).toEqual([])

    expect(network.requests).toEqual(['POST /books', `PATCH /books/${emma.id}`, `DELETE /books/${emma.id}`])
    expect(seen).toEqual([1, 1, 0])
  })

  it('refuses a save made from an outdated copy, and shows the latest row instead', async () => {
    const books = client().table<Book>('books')
    const emma = await books.create({ title: 'Emma', year: 1815 })
    await books.list()
    await client().table<Book>('books').update(emma.id, { year: 1816 }, emma.rev)

    const refused = await books.update(emma.id, { year: 1900 }, emma.rev).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(OutdatedDataError)
    expect((refused as OutdatedDataError).row).toMatchObject({ year: 1816, rev: 2 })
    expect(books.peek()![0]).toMatchObject({ year: 1816, rev: 2 })
  })

  it('takes a row an endpoint of the app\'s own returned, so the copies show it', async () => {
    const mine = client()
    const books = mine.table<Book>('books')
    const emma = await books.create({ title: 'Emma', year: 1815 })
    await books.list()
    const seen: (number | null)[] = []
    books.onFresh((rows) => seen.push(rows.find((row) => row.id === emma.id)?.year ?? null))

    // changed behind the table's back, as an endpoint of the app's own would
    const { row } = await mine.request<{ row: Book }>('PATCH', `/books/${emma.id}`, { year: 1816 })
    expect(books.peek()!.find((book) => book.id === emma.id)).toMatchObject({ year: 1815 })
    books.keep(row)
    expect(books.peek()!.find((book) => book.id === emma.id)).toMatchObject({ year: 1816, rev: 2 })
    expect(seen).toEqual([1816])
  })

  it('passes on what the backend says is wrong with a row', async () => {
    const error = (await client().table<Book>('books').create({ author: 'Nobody' }).catch((e: unknown) => e)) as ApiError
    expect([error.status, error.message]).toEqual([422, 'title is required'])
    expect(error.details).toEqual([{ field: 'title', message: 'is required' }])
  })

  it('fails when the backend cannot be reached, on a table that keeps no queue', async () => {
    network.offline = true
    await expect(client().table<Book>('books').create({ title: 'Emma' })).rejects.toBeInstanceOf(TransientApiError)
  })
})

describe('saves made while offline', () => {
  it('are shown as done, kept in a queue, and sent in order once the backend answers again', async () => {
    const storage = memoryStorage()
    const made = client(storage)
    const books = made.table<Book>('books', { offline: true })
    const emma = await books.create({ title: 'Emma', author: 'Jane Austen', year: 1815 })
    const kept = await books.create({ title: 'Persuasion', author: 'Jane Austen', year: 1817 })
    await books.list()

    network.offline = true
    const added = await books.create({ title: 'Sanditon', author: 'Jane Austen' })
    expect(added).toMatchObject({ title: 'Sanditon', pending: true })
    expect(added.id).toMatch(/^pending:/)
    await books.update(added.id, { year: 1817 })
    await books.update(emma.id, { borrowed: true }, emma.rev)
    await books.update(emma.id, { loanDate: '2026-10-02' }, emma.rev)
    await books.remove(kept.id, kept.rev)

    expect(books.peek()!.map((book) => [book.title, book.year, book.borrowed ?? null, book.pending ?? false])).toEqual([
      ['Emma', 1815, true, true],
      ['Sanditon', 1817, null, true],
    ])
    expect(made.pending().map((save) => save.op)).toEqual(['create', 'update', 'update', 'update', 'remove'])
    expect((await onServer('books')).map((book) => book.title)).toEqual(['Emma', 'Persuasion'])

    network.offline = false
    await made.flush()
    expect(made.pending()).toEqual([])
    expect((await onServer('books')).map((book) => [book.id, book.title, book.year, book.borrowed, book.loan_date, book.rev])).toEqual([
      ['AUS-EMM-1815', 'Emma', 1815, 1, '2026-10-02', 3],
      ['AUS-SAN-0000', 'Sanditon', 1817, null, null, 2],
    ])
    expect(books.peek()!.map((book) => [book.id, book.pending ?? false])).toEqual([['AUS-EMM-1815', false], ['AUS-SAN-0000', false]])
  })

  it('survive a reload, and go out when the app is opened again', async () => {
    const storage = memoryStorage()
    network.offline = true
    await client(storage).table<Book>('books', { offline: true }).create({ title: 'Emma', author: 'Jane Austen', year: 1815 })

    network.offline = false
    const reopened = client(storage)
    expect(reopened.pending()).toHaveLength(1)
    await reopened.flush()
    expect((await onServer('books')).map((book) => book.id)).toEqual(['AUS-EMM-1815'])
  })

  it('add nothing twice when the first try did arrive and only its answer was lost', async () => {
    const made = client()
    const books = made.table<Book>('books', { offline: true })
    network.loseAnswers = 1
    const shown = await books.create({ title: 'Emma', author: 'Jane Austen', year: 1815 })
    expect(shown.pending).toBe(true)
    expect(await onServer('books')).toHaveLength(1)

    await made.flush()
    expect((await onServer('books')).map((book) => book.id)).toEqual(['AUS-EMM-1815'])
    expect(made.pending()).toEqual([])
  })

  it('count an update as done when the backend already holds its values', async () => {
    const made = client()
    const books = made.table<Book>('books', { offline: true })
    const emma = await books.create({ title: 'Emma', year: 1815 })
    const problems: QueueProblem[] = []
    made.onProblem((problem) => problems.push(problem))

    network.loseAnswers = 1
    await books.update(emma.id, { borrowed: true }, emma.rev)
    await made.flush()
    expect(problems).toEqual([])
    expect(made.pending()).toEqual([])
    expect((await onServer('books'))[0]).toMatchObject({ borrowed: 1, rev: 2 })
  })

  it('drop a save the backend refuses once it can be sent, report it, and show the backend\'s version again', async () => {
    const made = client()
    const books = made.table<Book>('books', { offline: true })
    const emma = await books.create({ title: 'Emma', year: 1815 })
    await books.list()
    const problems: QueueProblem[] = []
    made.onProblem((problem) => problems.push(problem))

    network.offline = true
    await books.update(emma.id, { year: 1900 }, emma.rev)
    await books.create({ author: 'No title' })
    network.offline = false
    // someone else saves the row meanwhile
    await client().table<Book>('books').update(emma.id, { year: 1816 }, emma.rev)

    await made.flush()
    expect(problems.map((problem) => [problem.save.op, problem.error.status])).toEqual([['update', 409], ['create', 422]])
    expect(made.pending()).toEqual([])
    expect(books.peek()!.map((book) => [book.year, book.pending ?? false])).toEqual([[1816, false]])
  })

  it('stay queued while the backend is still out of reach', async () => {
    const made = client()
    network.offline = true
    await made.table<Book>('books', { offline: true }).create({ title: 'Emma' })
    await made.flush()
    expect(made.pending()).toHaveLength(1)
  })

  it('tell whoever shows the count as the queue fills and empties', async () => {
    const made = client()
    const counts: number[] = []
    made.onPending((saves) => counts.push(saves.length))
    network.offline = true
    await made.table<Book>('books', { offline: true }).create({ title: 'Emma' })
    network.offline = false
    await made.flush()
    expect(counts).toEqual([1, 0])
  })
})

it('tells the backend someone opened the app, once, without ever failing', async () => {
  const made = client()
  made.visit()
  made.visit()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(network.requests).toEqual(['POST /sync/visit'])
  network.offline = true
  expect(() => client().visit()).not.toThrow()
})

it("reads an endpoint of the app's own, kept like a table's", async () => {
  const storage = memoryStorage()
  expect(await client(storage).read('overview', '/overview')).toEqual({ books: 0, onLoan: 0 })
  expect(client(storage).peek('overview')).toEqual({ books: 0, onLoan: 0 })
})
