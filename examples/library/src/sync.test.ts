/**
 * The sheet sync, end to end: the example app on a real d1 database, with a
 * spreadsheet kept in memory standing in for google's. The merge's own cases
 * are tested in the server package; here it's the whole trip, both ways.
 */
import { counting, createSync, d1, migrate, readTab, VALIDATION_TAB, type Cell } from '@lndrstrll/pomuku-server'
import { defineSchema, table, text } from '@lndrstrll/pomuku-server/schema'
import { databaseUse, memorySheets, testD1, testGoogle } from '@lndrstrll/pomuku-server/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { schema } from './schema.js'
import { library } from './worker.js'

const ADMIN = 'ada@example.com'
const SECRET = 'a-long-sync-secret'
// the sheet's own order, with a column the app knows nothing about
const CATALOG = ['Title', 'ID', 'Author', 'Notes', 'Year', 'Language', 'Owner', 'Borrowed', 'Loan date', 'Archived']
const USERS = ['Email', 'Name', 'Language', 'Role', 'Owner']

let env: { DB: D1Database; GOOGLE_CLIENT_ID: string; ADMIN_EMAILS: string; SYNC_SECRET: string }
let google: Awaited<ReturnType<typeof testGoogle>>
let dispose: () => Promise<void>
let sheet: ReturnType<typeof memorySheets>
let app: ReturnType<typeof library>
let admin: string
let clock: Date
const deferred: Promise<unknown>[] = []
const context = { waitUntil: (work: Promise<unknown>) => void deferred.push(work), passThroughOnException() {} } as unknown as ExecutionContext

async function call(method: string, path: string, options: { token?: string; body?: unknown; secret?: string } = {}) {
  const headers: Record<string, string> = {}
  if (options.token) headers.authorization = `Bearer ${options.token}`
  if (options.secret) headers['x-sync-secret'] = options.secret
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const response = await app.fetch(
    new Request(`https://api.example/api/v1${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) }),
    env,
    context,
  )
  return { response, status: response.status, json: (await response.json()) as any }
}

/** Waits for whatever was left running after the answers so far. */
const settle = async () => {
  while (deferred.length) await deferred.shift()
}
const save = async (method: string, path: string, body?: unknown) => {
  const result = await call(method, path, { token: admin, body })
  await settle()
  return result
}
/** The sheet's "sync now": asks until there's nothing more. */
async function syncNow(query = '') {
  const rounds = []
  for (let i = 0; i < 20; i++) {
    const { json } = await call('POST', `/sync${query}`, { secret: SECRET })
    rounds.push(json)
    if (json.done !== false) break
  }
  return rounds
}
const catalog = () => sheet.tabs.Catalog!
const sheetRow = (id: string) => catalog().find((row) => row[1] === id)
const book = async (id: string) => (await call('GET', `/books/${id}`)).json.row
const history = async (limit = 1) => (await call('GET', `/history?limit=${limit}`, { token: admin })).json.entries
const rows = async (sql: string) => (await env.DB.prepare(sql).all()).results

/** A fresh database, sheet and app for each group of tests. */
async function start(tabs: Record<string, Cell[][]> = { Catalog: [CATALOG], Users: [USERS] }, batch?: number) {
  await dispose?.()
  const database = await testD1()
  dispose = database.dispose
  env = { DB: database.binding, GOOGLE_CLIENT_ID: google.clientId, ADMIN_EMAILS: ADMIN, SYNC_SECRET: SECRET }
  await migrate(d1(env.DB), schema)
  sheet = memorySheets(tabs)
  clock = new Date('2026-10-02T10:00:00Z')
  app = library({ verifyGoogleToken: google.verify, now: () => clock, sheets: () => sheet, ...(batch ? { syncBatch: batch } : {}) })
  admin = (await call('POST', '/session', { body: { credential: await google.sign({ email: ADMIN, name: 'Ada' }) } })).json.token
  sheet.calls.length = 0
}

beforeAll(async () => {
  google = await testGoogle()
})
afterAll(() => dispose?.())

describe('a save reaches the sheet', () => {
  beforeAll(() => start())

  it('adds a new row under the sheet\'s own headers, wherever they are, after the answer has gone out', async () => {
    const created = await call('POST', '/books', { token: admin, body: { title: 'Emma', author: 'Jane Austen', year: 1815, languages: ['English', 'Italian'], borrowed: false } })
    expect(created.status).toBe(201)
    expect(catalog()).toHaveLength(1)
    await settle()
    expect(catalog()[1]).toEqual(['Emma', 'AUS-EMM-1815', 'Jane Austen', '', 1815, 'English, Italian', '', false, '', ''])
    expect(await rows('SELECT * FROM outbox')).toEqual([])
  })

  it('writes only the cells the app changed, so an edit in the sheet to the same row is not lost', async () => {
    sheet.edit(() => {
      sheetRow('AUS-EMM-1815')![3] = 'signed copy'
      sheetRow('AUS-EMM-1815')![6] = 'Ada'
    })
    await save('PATCH', '/books/AUS-EMM-1815', { borrowed: true, loanDate: '2026-10-02' })
    // the day is a date cell (the sheet's day count), not text that looks like one
    expect(sheetRow('AUS-EMM-1815')).toEqual(['Emma', 'AUS-EMM-1815', 'Jane Austen', 'signed copy', 1815, 'English, Italian', 'Ada', true, 46297, ''])
    // the owner typed in the sheet is still to be pulled
    expect((await book('AUS-EMM-1815')).owner).toBeNull()
    await syncNow()
    expect((await book('AUS-EMM-1815')).owner).toBe('Ada')
  })

  it('fills only its own columns of a new row, and has the sheet show a day as a date', async () => {
    const append = vi.spyOn(sheet, 'append')
    const write = vi.spyOn(sheet, 'write')
    await save('POST', '/books', { title: 'Lady Susan', author: 'Jane Austen', borrowed: true, loanDate: '2026-10-02' })
    // `Notes` is nobody's column but the sheet's: a formula there would go on filling it
    expect(append).toHaveBeenLastCalledWith('Catalog', [['Lady Susan', 'AUS-LAD-0000', 'Jane Austen', null, null, null, null, true, 46297, null]])
    expect(write).toHaveBeenLastCalledWith([{ tab: 'Catalog', range: 'I3', values: [['2026-10-02']], typed: true }])
    expect(sheetRow('AUS-LAD-0000')).toEqual(['Lady Susan', 'AUS-LAD-0000', 'Jane Austen', '', '', '', '', true, 46297, ''])
    await save('DELETE', '/books/AUS-LAD-0000')
    vi.restoreAllMocks()
  })

  it('never sends a row twice when two saves land at the same moment', async () => {
    // the sheet takes its time, so the second save's push starts while the first is still writing
    const append = sheet.append.bind(sheet)
    vi.spyOn(sheet, 'append').mockImplementation(async (tab, rows) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return append(tab, rows)
    })
    const add = (title: string) => call('POST', '/books', { token: admin, body: { title, author: 'Fanny Burney' } })
    const made = await Promise.all([add('Evelina'), add('Cecilia'), add('Camilla')])
    await settle()
    vi.restoreAllMocks()
    const ids = made.map((answer) => answer.json.row.id)
    expect(ids.map((id) => catalog().filter((row) => row[1] === id).length)).toEqual([1, 1, 1])
    expect(await rows('SELECT * FROM outbox')).toEqual([])
    // and taking them away leaves nothing behind for a pull to bring back
    for (const id of ids) await save('DELETE', `/books/${id}`)
    await syncNow()
    expect(catalog().filter((row) => ids.includes(String(row[1])))).toEqual([])
    expect(await rows("SELECT id FROM books WHERE author = 'Fanny Burney'")).toEqual([])
  })

  it('lets the app win where both changed the same cell, keeping the sheet\'s value in history', async () => {
    sheet.edit(() => void (sheetRow('AUS-EMM-1815')![4] = 1816))
    await save('PATCH', '/books/AUS-EMM-1815', { year: 1817 })
    expect(sheetRow('AUS-EMM-1815')![4]).toBe(1817)
    const [entry] = await history()
    expect([entry.actor, entry.action, entry.entityId, entry.changes]).toEqual([
      'sheet', 'conflict', 'AUS-EMM-1815', 'year: the sheet\'s "1816" was replaced by the app\'s "1817"',
    ])
    await syncNow()
    expect((await book('AUS-EMM-1815')).year).toBe(1817)
  })

  it('removes the row of a deleted book', async () => {
    await save('POST', '/books', { title: 'Persuasion', author: 'Jane Austen', year: 1817 })
    expect(catalog()).toHaveLength(3)
    await save('DELETE', '/books/AUS-PER-1817')
    expect(catalog().map((row) => row[1])).toEqual(['ID', 'AUS-EMM-1815'])
  })

  it('creates a tab the sheet does not have yet, with its headers', async () => {
    await save('POST', '/notes', { bookId: 'AUS-EMM-1815', text: 'first edition?' })
    expect(sheet.tabs.Notes![0]).toEqual(['ID', 'Book', 'Note'])
    expect(sheet.tabs.Notes![1]!.slice(1)).toEqual(['AUS-EMM-1815', 'first edition?'])
  })

  it('keeps what a failed push did not send, and sends it with the next save', async () => {
    sheet.fail(1)
    await save('PATCH', '/books/AUS-EMM-1815', { owner: 'Bob' })
    expect(sheetRow('AUS-EMM-1815')![6]).toBe('Ada')
    expect(await rows('SELECT entity_id FROM outbox')).toEqual([{ entity_id: 'AUS-EMM-1815' }])

    await save('POST', '/books', { title: 'Sanditon', author: 'Jane Austen' })
    expect(sheetRow('AUS-EMM-1815')![6]).toBe('Bob')
    expect(sheetRow('AUS-SAN-0000')![0]).toBe('Sanditon')
    expect(await rows('SELECT * FROM outbox')).toEqual([])
  })

  it('sends what a failed push left behind when someone opens the app, too', async () => {
    sheet.fail(1)
    await save('PATCH', '/books/AUS-SAN-0000', { year: 1817 })
    expect(sheetRow('AUS-SAN-0000')![4]).toBe('')
    clock = new Date(clock.getTime() + 6 * 60_000)
    expect((await call('POST', '/sync/visit')).json).toEqual({ ok: true, ran: true })
    expect(sheetRow('AUS-SAN-0000')![4]).toBe(1817)
  })
})

describe('an edit in the sheet reaches the app', () => {
  beforeAll(async () => {
    await start()
    await save('POST', '/books', { title: 'Emma', author: 'Jane Austen', year: 1815 })
    await save('POST', '/books', { title: 'Persuasion', author: 'Jane Austen', year: 1817 })
    await syncNow()
  })

  it('does not read the sheet at all when it has not changed since the last pull', async () => {
    sheet.calls.length = 0
    clock = new Date(clock.getTime() + 6 * 60_000)
    expect((await call('POST', '/sync/visit')).json.ran).toBe(true)
    expect(sheet.calls).toEqual(['modifiedTime'])
  })

  it('does not even ask when the last look was a few minutes ago', async () => {
    sheet.calls.length = 0
    const visit = await call('POST', '/sync/visit')
    expect(visit.json).toEqual({ ok: true, ran: false })
    expect(sheet.calls).toEqual([])
    expect(databaseUse(visit.response)).toEqual({ read: 0, written: 0, statements: 0 })
  })

  it('applies a changed cell, counts the save, and logs it as made in the sheet', async () => {
    sheet.edit(() => {
      sheetRow('AUS-EMM-1815')![0] = 'Emma, a novel'
      sheetRow('AUS-EMM-1815')![7] = 'yes'
    })
    clock = new Date(clock.getTime() + 6 * 60_000)
    await call('POST', '/sync/visit')
    expect(await book('AUS-EMM-1815')).toMatchObject({ title: 'Emma, a novel', borrowed: true, rev: 2, updatedAt: clock.toISOString() })
    const [entry] = await history()
    expect([entry.actor, entry.actorKind, entry.action, entry.label, entry.changes]).toEqual([
      'sheet', 'sheet', 'update', 'Emma, a novel', 'title: Emma → Emma, a novel; borrowed:  → true',
    ])
    // a copy opened before the pull is now outdated
    expect((await call('PATCH', '/books/AUS-EMM-1815', { token: admin, body: { rev: 1, year: 1900 } })).status).toBe(409)
  })

  it('gives a new row an id, writes it back, and does not pull its own writing again', async () => {
    sheet.edit((tabs) => void tabs.Catalog!.push(['Northanger Abbey', '', 'Jane Austen', 'typed here', 1817]))
    const rounds = await syncNow()
    expect(rounds.map((round) => round.pulled).find((pulled) => pulled.table === 'books' && pulled.added)).toMatchObject({ added: 1 })
    expect(catalog().at(-1)!.slice(0, 2)).toEqual(['Northanger Abbey', 'AUS-NOR-1817'])
    expect(await book('AUS-NOR-1817')).toMatchObject({ title: 'Northanger Abbey', year: 1817, rev: 1 })
    expect((await history())[0]).toMatchObject({ actor: 'sheet', action: 'create', entityId: 'AUS-NOR-1817' })

    sheet.calls.length = 0
    clock = new Date(clock.getTime() + 6 * 60_000)
    await call('POST', '/sync/visit')
    expect(sheet.calls).toEqual(['modifiedTime'])
  })

  it('archives a book whose row was deleted in the sheet', async () => {
    sheet.edit((tabs) => void tabs.Catalog!.splice(catalog().indexOf(sheetRow('AUS-PER-1817')!), 1))
    await syncNow()
    expect(await book('AUS-PER-1817')).toMatchObject({ archived: true, rev: 2 })
    expect((await history())[0].changes).toBe('removed from the sheet; archived:  → true')
    // and stays out of the sheet
    await syncNow()
    expect(sheetRow('AUS-PER-1817')).toBeUndefined()
  })

  it('sends an archived book back to the sheet once it is restored in the app', async () => {
    const { rev } = await book('AUS-PER-1817')
    await save('PATCH', '/books/AUS-PER-1817', { rev, archived: false })
    expect(sheetRow('AUS-PER-1817')).toEqual(['Persuasion', 'AUS-PER-1817', 'Jane Austen', '', 1817, '', '', '', '', false])
  })

  it('removes a row where the table cannot archive, keeping its fields in history', async () => {
    await save('POST', '/notes', { bookId: 'AUS-EMM-1815', text: 'to delete in the sheet' })
    await syncNow()
    const id = sheet.tabs.Notes![1]![0] as string
    sheet.edit((tabs) => void tabs.Notes!.splice(1, 1))
    await syncNow()
    expect((await call('GET', `/notes/${id}`, { token: admin })).status).toBe(404)
    expect((await history())[0]).toMatchObject({ action: 'delete', changes: 'removed from the sheet; bookId: AUS-EMM-1815; text: to delete in the sheet' })
  })

  it('lists what it could not take on the validation tab, and clears the list once it is fixed', async () => {
    sheet.edit((tabs) => {
      sheetRow('AUS-EMM-1815')![4] = 'circa 1815'
      tabs.Catalog!.push(['', '', 'Nobody', '', 1900])
    })
    await syncNow()
    expect((await book('AUS-EMM-1815')).year).toBe(1815)
    expect(sheet.tabs[VALIDATION_TAB]).toEqual([
      ['Tab', 'Row', 'ID', 'Column', 'Value', 'Problem'],
      ['Catalog', 2, 'AUS-EMM-1815', 'Year', 'circa 1815', 'must be a whole number'],
      ['Catalog', 5, '', 'Title', '', 'is required; the row was not added'],
    ])

    sheet.edit((tabs) => {
      sheetRow('AUS-EMM-1815')![4] = 1816
      tabs.Catalog!.pop()
    })
    await syncNow()
    expect((await book('AUS-EMM-1815')).year).toBe(1816)
    expect(sheet.tabs[VALIDATION_TAB]!.filter((row) => row.some(Boolean))).toEqual([['Tab', 'Row', 'ID', 'Column', 'Value', 'Problem']])
  })

  it('adds someone typed on the users tab to the allowlist', async () => {
    sheet.edit((tabs) => void tabs.Users!.push(['Bob@Example.com', 'Bob', 'it', '', 'Bob']))
    await syncNow()
    const signedIn = await call('POST', '/session', { body: { credential: await google.sign({ email: 'bob@example.com' }) } })
    expect(signedIn.json.user).toEqual({ name: 'Bob', language: 'it', role: 'member' })
  })

  it('signs out for good someone taken off the users tab, and nobody else', async () => {
    const { token } = (await call('POST', '/session', { body: { credential: await google.sign({ email: 'bob@example.com' }) } })).json
    expect((await call('GET', '/notes', { token })).status).toBe(200)
    const bob = sheet.tabs.Users!.find((row) => String(row[0]).toLowerCase() === 'bob@example.com')!
    sheet.edit((tabs) => void tabs.Users!.splice(tabs.Users!.indexOf(bob), 1))
    await syncNow()
    sheet.edit((tabs) => void tabs.Users!.push(bob))
    await syncNow()
    // back on the list, but the old sign-in stays ended
    expect((await call('GET', '/notes', { token })).status).toBe(401)
    expect((await call('GET', '/notes', { token: admin })).status).toBe(200)
  })

  it('keeps the rows of a tab that lost most of them, unless asked to remove them', async () => {
    for (let i = 0; i < 12; i++) await save('POST', '/notes', { bookId: 'AUS-EMM-1815', text: `note ${i}` })
    await syncNow()
    sheet.edit((tabs) => void tabs.Notes!.splice(1))
    await syncNow()
    expect((await call('GET', '/notes', { token: admin })).json.rows).toHaveLength(12)
    expect(sheet.tabs[VALIDATION_TAB]!.find((row) => row[0] === 'Notes')).toEqual([
      'Notes', '', '', '', '12',
      'this many rows are missing from the tab; they were kept. to remove them, run the sync asking for missing rows to be removed',
    ])

    await syncNow('?missing=remove')
    expect((await call('GET', '/notes', { token: admin })).json.rows).toEqual([])
  })

  it('syncs nothing from a tab that is missing or renamed, and says so', async () => {
    sheet.edit((tabs) => {
      tabs['Catalog (old)'] = tabs.Catalog!
      delete tabs.Catalog
    })
    await syncNow()
    expect((await call('GET', '/books')).json.rows.length).toBeGreaterThan(0)
    expect(sheet.tabs[VALIDATION_TAB]!.find((row) => row[0] === 'Catalog')![5]).toBe('this tab is missing; nothing was synced')
  })
})

describe('a sheet with nothing wrong in it', () => {
  it('is not written to by a pull: an empty validation tab is left alone', async () => {
    await start({ Catalog: [CATALOG, ['Emma', 'AUS-EMM-1815', 'Jane Austen', '', 1815]], Users: [USERS], [VALIDATION_TAB]: [['Tab', 'Row', 'ID', 'Column', 'Value', 'Problem']] })
    await syncNow()
    expect(sheet.calls.filter((name) => name === 'clear' || name === 'write' || name === 'addTab')).toEqual([])
  })
})

describe('a first import', () => {
  it('builds the database from a sheet that already exists, a batch of rows per run, giving ids to rows without one', async () => {
    const existing: Cell[][] = Array.from({ length: 25 }, (_, i) => [`Book ${i}`, i < 5 ? `OLD-${i}` : '', 'Some Author', '', 1990 + i, 'English', 'Ada', i % 2 === 0])
    await start({ Catalog: [CATALOG, ...existing], Users: [USERS, ['bob@example.com', 'Bob', 'en', 'member', 'Bob']] }, 10)

    const rounds = await syncNow()
    expect(rounds.filter((round) => round.pulled.table === 'books').map((round) => round.pulled.added)).toEqual([10, 10, 5])
    expect(rounds.at(-1)!.done).toBe(true)

    const books = (await call('GET', '/books')).json.rows
    expect(books).toHaveLength(25)
    expect(books.filter((b: any) => b.id.startsWith('OLD-'))).toHaveLength(5)
    expect(new Set(catalog().slice(1).map((row) => row[1])).size).toBe(25)
    expect(catalog().slice(1).every((row) => row[1])).toBe(true)
    expect((await rows('SELECT COUNT(*) AS n FROM snapshot'))[0]!.n).toBe(27)
    expect((await call('GET', '/users', { token: admin })).json.rows.map((u: any) => u.email).sort()).toEqual([ADMIN, 'bob@example.com'])

    // and a second run finds nothing to do
    const again = await syncNow()
    expect(again.every((round) => round.pulled.added === 0 && round.pulled.applied === 0)).toBe(true)
    // the admin signed in before the import was not on the sheet: the app's copy went there
    expect(sheet.tabs.Users!.map((row) => row[0])).toEqual(['Email', 'bob@example.com', ADMIN])
  })
})

describe('who may start a sync', () => {
  beforeEach(() => start())

  it('lets in the sync secret and admins, and nobody else', async () => {
    expect((await call('POST', '/sync', { secret: SECRET })).status).toBe(200)
    expect((await call('POST', '/sync', { token: admin })).status).toBe(200)
    expect((await call('POST', '/sync', { secret: 'wrong' })).status).toBe(401)
    expect((await call('POST', '/sync')).status).toBe(401)
    const made = await call('POST', '/tokens', { token: admin, body: { name: 'assistant', scope: 'write' } })
    expect((await call('POST', '/sync', { token: made.json.token })).status).toBe(403)
  })

  it('says so when google cannot be reached, and when no sheet is connected', async () => {
    sheet.fail(1)
    const down = await call('POST', '/sync', { secret: SECRET })
    expect([down.status, down.json.error]).toEqual([502, 'the sheet could not be synced: google answered 503: unavailable'])

    // a visit is open to anyone, so it doesn't say why
    sheet.fail(1)
    clock = new Date(clock.getTime() + 6 * 60_000)
    const visit = await call('POST', '/sync/visit')
    expect([visit.status, visit.json.error]).toEqual([502, 'the sheet could not be synced'])

    app = library({ verifyGoogleToken: google.verify, sheets: () => null })
    expect((await call('POST', '/sync', { secret: SECRET })).status).toBe(503)
    expect((await call('POST', '/sync/visit')).json).toEqual({ ok: true, ran: false })
  })

  it('can be run by something other than a request, such as a scheduled trigger', async () => {
    sheet.edit((tabs) => void tabs.Catalog!.push(['Emma', '', 'Jane Austen', '', 1815]))
    const result = await app.sync(env)
    expect(result!.pulled).toMatchObject({ table: 'books', added: 1 })
  })
})

describe('a tab kept whole', () => {
  const SHELVES: Cell[][] = [['Room', 'Shelf'], ['Study', 'A'], ['', 'B'], ['Hall', 'C']]
  const withShelves = { ...schema, tabs: { shelves: 'Shelves' } }

  it('is read as the sheet has it, in its turn of a round, and read again only once the sheet has changed', async () => {
    await start({ Catalog: [CATALOG], Users: [USERS], Shelves: SHELVES })
    const db = d1(env.DB)
    const sync = createSync({ schema: withShelves, now: () => clock })
    expect(await readTab(db, 'shelves')).toEqual([])

    const turns = []
    for (let more = true; more; ) {
      const pulled = await sync.pull(db, sheet)
      turns.push(pulled.table)
      more = pulled.more
    }
    expect(turns).toEqual(['books', 'notes', 'users', 'tab:shelves'])
    expect(await readTab(db, 'shelves')).toEqual([['Room', 'Shelf'], ['Study', 'A'], ['', 'B'], ['Hall', 'C']])
    expect((await sync.pull(db, sheet)).changed).toBe(false)

    sheet.edit((tabs) => void tabs.Shelves!.push(['', 'D']))
    for (let more = true; more; ) more = (await sync.pull(db, sheet)).more
    expect(await readTab(db, 'shelves')).toHaveLength(5)
  })

  it('keeps what it last read when the tab goes missing, and says so', async () => {
    const db = d1(env.DB)
    const sync = createSync({ schema: withShelves, now: () => clock })
    sheet.edit((tabs) => void delete tabs.Shelves)
    for (let more = true; more; ) more = (await sync.pull(db, sheet)).more
    expect(await readTab(db, 'shelves')).toHaveLength(5)
    expect(sheet.tabs[VALIDATION_TAB]!.slice(1)).toEqual([['Shelves', '', '', '', '', 'this tab is missing; what the app last read of it was kept']])
  })
})

/**
 * What the sync costs in d1's count of rows, on top of the save or the visit
 * that started it. A pull reads a table twice over (its rows and their
 * snapshots), which is why it only runs when the sheet has changed.
 */
describe('rows read and written by a sync', () => {
  it('stays within what each step was measured to cost', async () => {
    const existing: Cell[][] = Array.from({ length: 200 }, (_, i) => [`Book ${i}`, `B-${String(i).padStart(3, '0')}`, 'Some Author', '', 1900 + (i % 100), 'English', 'Ada', false])
    await start({ Catalog: [CATALOG, ...existing], Users: [USERS] }, 200)
    await syncNow()
    const sync = createSync({ schema, now: () => clock, batch: 200 })
    const report: Record<string, { read: number; written: number; statements: number; 'sheet calls': number }> = {}
    const measure = async (name: string, run: (db: ReturnType<typeof counting>) => Promise<unknown>, ceiling: { read: number; written: number }) => {
      const db = counting(d1(env.DB))
      sheet.calls.length = 0
      await run(db)
      report[name] = { read: db.use.rowsRead, written: db.use.rowsWritten, statements: db.use.statements, 'sheet calls': sheet.calls.length }
      expect(db.use.rowsRead, `${name}: rows read`).toBeLessThanOrEqual(ceiling.read)
      expect(db.use.rowsWritten, `${name}: rows written`).toBeLessThanOrEqual(ceiling.written)
    }

    // saves made through an app with no sheet, so that the only push is the one being measured
    const withSheet = app
    const quiet = library({ verifyGoogleToken: google.verify, now: () => clock, sheets: () => null })

    await measure('push with nothing waiting', (db) => sync.push(db, sheet), { read: 1, written: 0 })
    app = quiet
    await call('PATCH', '/books/B-007', { token: admin, body: { borrowed: true } })
    await measure('push after one save', (db) => sync.push(db, sheet), { read: 10, written: 6 })
    await call('POST', '/books', { token: admin, body: { title: 'One more', author: 'New Author', year: 2026 } })
    await measure('push after one new row', (db) => sync.push(db, sheet), { read: 8, written: 7 })
    app = withSheet
    await syncNow()

    clock = new Date(clock.getTime() + 6 * 60_000)
    await measure('visit, sheet unchanged', (db) => sync.visit(db, sheet), { read: 4, written: 1 })
    sheet.edit(() => void (sheetRow('B-007')![0] = 'Book 7, retitled'))
    clock = new Date(clock.getTime() + 6 * 60_000)
    await measure('visit, sheet changed: pull of a 201-row tab, one row applied', (db) => sync.visit(db, sheet), { read: 409, written: 4 })
    console.table(report)
  })
})

describe('an id minted in the sheet and in the app at once', () => {
  beforeAll(() => start())

  it('gives a new row another id when a save in the app takes the one it was minted during the pull', async () => {
    sheet.edit((tabs) => void tabs.Catalog!.push(['Lady Susan', '', 'Jane Austen', '', 1871]))
    const write = sheet.write
    // the app's save lands after the pull has minted the id, before its rows go in
    sheet.write = async (ranges) => {
      if (!JSON.stringify(ranges).includes('"AUS-LAD-1871"')) return write(ranges)
      sheet.write = write
      await env.DB.prepare("INSERT INTO books (id, title, author, year, updated_at) VALUES ('AUS-LAD-1871', 'Lady Susan', 'Jane Austen', 1871, ?)")
        .bind(clock.toISOString())
        .run()
      return write(ranges)
    }
    await syncNow()
    expect(sheet.write).toBe(write)
    // the app's row reaches the sheet too: one row each, under its own id
    expect(catalog().filter((row) => row[0] === 'Lady Susan').map((row) => row[1]).sort()).toEqual(['AUS-LAD-1871', 'AUS-LAD-1871-2'])
    expect(await book('AUS-LAD-1871-2')).toMatchObject({ title: 'Lady Susan', rev: 1 })
    expect((await history())[0]).toMatchObject({ actor: 'sheet', action: 'create', entityId: 'AUS-LAD-1871-2' })
  })
})

describe('a sheet that already has a tab called Validation', () => {
  const own = [['Checked by', 'On'], ['Ada', '2026-10-01']]

  beforeAll(async () => {
    await start({ Catalog: [CATALOG], Users: [USERS], Validation: own.map((row) => [...row]) })
    app = library({ verifyGoogleToken: google.verify, now: () => clock, sheets: () => sheet, schema: { ...schema, validationTab: 'Sync problems' } })
  })

  it('lists the problems on the tab the app names, and leaves that one alone', async () => {
    sheet.edit((tabs) => void tabs.Catalog!.push(['', '', 'Nobody', '', 1900]))
    const [round] = await syncNow()
    expect(round.validationTab).toBe('Sync problems')
    expect(sheet.tabs['Sync problems']).toEqual([
      ['Tab', 'Row', 'ID', 'Column', 'Value', 'Problem'],
      ['Catalog', 2, '', 'Title', '', 'is required; the row was not added'],
    ])
    expect(sheet.tabs.Validation).toEqual(own)
  })

  it('refuses a validation tab that is one the sync reads', () => {
    expect(() => defineSchema({ tables: { books: table({ tab: 'Catalog', columns: { title: text('Title') } }) }, validationTab: 'Catalog' })).toThrow(
      'the validation tab "Catalog" is a tab the sync reads',
    )
  })
})

describe('a tab larger than a part', () => {
  const PART = 3
  const book = (i: number): Cell[] => [`Book ${i}`, `B-${i}`, 'Some Author', '', 1990 + i, 'English', 'Ada', false]
  /** The sync, one run at a time: each answer says which tab it looked at. */
  const once = async () => (await call('POST', '/sync', { secret: SECRET })).json

  beforeAll(async () => {
    await start({ Catalog: [CATALOG, ...Array.from({ length: 8 }, (_, i) => book(i))], Users: [USERS] })
    app = library({ verifyGoogleToken: google.verify, now: () => clock, sheets: () => sheet, syncPullRows: PART })
    await syncNow()
    expect((await call('GET', '/books')).json.rows).toHaveLength(8)
  })

  it('compares it a part per run, applying what changed in each, and removes nothing until the last part', async () => {
    sheet.edit((tabs) => {
      tabs.Catalog![1]![4] = 2001
      tabs.Catalog![8]![4] = 2008
    })
    const runs = await syncNow()
    // the users tab, then the catalog's three parts of 3, 3 and 2 rows
    expect(runs.filter((run) => run.pulled.table === 'books').map((run) => run.pulled.applied)).toEqual([1, 0, 1])
    expect((await call('GET', '/books/B-0')).json.row.year).toBe(2001)
    expect((await call('GET', '/books/B-7')).json.row.year).toBe(2008)
  })

  it('archives a row deleted in the sheet once the last part has been compared, and only that row', async () => {
    sheet.edit((tabs) => void tabs.Catalog!.splice(5, 1))
    await syncNow()
    const shelved = (await call('GET', '/books')).json.rows.filter((row: any) => !row.archived).map((row: any) => row.id)
    expect(shelved.sort()).toEqual(['B-0', 'B-1', 'B-2', 'B-3', 'B-5', 'B-6', 'B-7'])
    expect((await call('GET', '/books/B-4')).json.row.archived).toBe(true)
  })

  it('loses nothing to rows moving between two parts of a pull, and takes their edits by the end of the round', async () => {
    sheet.edit((tabs) => void (tabs.Catalog!.at(-1)![4] = 1700))
    let run = await once()
    while (run.pulled.table !== 'books') run = await once()
    // after the first part, a row above is deleted, so every row below moves up one, and the last row is edited again
    sheet.edit((tabs) => {
      tabs.Catalog!.splice(1, 1)
      tabs.Catalog!.at(-1)![4] = 1800
    })
    await syncNow()
    expect((await call('GET', '/books/B-7')).json.row.year).toBe(1800)
    const shelved = (await call('GET', '/books')).json.rows.filter((row: any) => !row.archived).map((row: any) => row.id)
    expect(shelved.sort()).toEqual(['B-1', 'B-2', 'B-3', 'B-5', 'B-6', 'B-7'])
    expect(sheet.tabs[VALIDATION_TAB] ?? []).toEqual([])
  })

  it('lists problems from every part, a repeated id from an earlier part among them, and gives new rows in a later part an id', async () => {
    sheet.edit((tabs) => {
      tabs.Catalog![1]![4] = 'soon'
      tabs.Catalog!.push(['Book again', 'B-1', 'Some Author', '', 1991], ['A new one', '', 'Ann Other', '', 2026])
    })
    await syncNow()
    const listed = sheet.tabs[VALIDATION_TAB]!.slice(1).map((row) => [row[1], row[2], row[5]])
    expect(listed).toEqual([
      [2, 'B-1', 'must be a whole number'],
      [8, 'B-1', 'this id is on an earlier row too; this row is ignored'],
    ])
    const added = catalog().at(-1)![1] as string
    expect(added).toBe('OTH-NEW-2026')
    expect((await call('GET', `/books/${added}`)).json.row.title).toBe('A new one')
  })
})
