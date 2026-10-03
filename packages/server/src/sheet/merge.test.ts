import { describe, expect, it } from 'vitest'
import { boolean, defineSchema, integer, list, table, text } from '../schema.js'
import type { Cell } from './cells.js'
import { planPull } from './merge.js'

const schema = defineSchema({
  tables: {
    books: table({
      tab: 'Catalog',
      columns: {
        title: text('Title', { required: true }),
        year: integer('Year'),
        languages: list('Language'),
        borrowed: boolean('Borrowed'),
      },
    }),
  },
})
const books = schema.tables.books
const HEADER = ['ID', 'Title', 'Year', 'Language', 'Borrowed']

type Fields = { title: string | null; year: number | null; languages: string[] | null; borrowed: boolean | null }
const emma: Fields = { title: 'Emma', year: 1815, languages: ['English'], borrowed: null }

/** Plans a pull of one row `B1` that the sheet, the app and the snapshot each hold as given. */
function one(sheet: Cell[] | null, app: Fields | null, snapshot: Fields | null, limit = 100) {
  return planPull({
    table: books,
    values: sheet ? [HEADER, sheet] : [HEADER],
    rows: new Map(app ? [['B1', { id: 'B1', rev: 3, ...app }]] : []),
    base: new Map(snapshot ? [['B1', snapshot]] : []),
    limit,
  })
}
const nothing = { updates: [], conflicts: [], inserts: [], gone: [], unsynced: [], issues: [], more: false }

describe('a row all three know', () => {
  it('does nothing when nobody changed anything', () => {
    expect(one(['B1', 'Emma', 1815, 'English', ''], emma, emma)).toMatchObject(nothing)
  })

  it('applies a field changed only in the sheet', () => {
    const plan = one(['B1', 'Emma', 1816, 'English, Italian', true], emma, emma)
    expect(plan.updates).toEqual([{ id: 'B1', rowNumber: 2, apply: { year: 1816, languages: ['English', 'Italian'], borrowed: true }, agree: {} }])
    expect(plan.conflicts).toEqual([])
  })

  it('applies a cell cleared in the sheet', () => {
    expect(one(['B1', 'Emma', '', 'English'], emma, emma).updates[0]!.apply).toEqual({ year: null })
  })

  it('leaves a field changed only in the app for the push', () => {
    expect(one(['B1', 'Emma', 1815, 'English', ''], { ...emma, year: 1816 }, emma)).toMatchObject(nothing)
  })

  it('only remembers the agreement when both made the same change', () => {
    const plan = one(['B1', 'Emma', 1816, 'English', ''], { ...emma, year: 1816 }, emma)
    expect(plan.updates).toEqual([{ id: 'B1', rowNumber: 2, apply: {}, agree: { year: 1816 } }])
  })

  it('lets the app win when both changed a field differently, and still applies the other fields', () => {
    const plan = one(['B1', 'Emma (sheet)', 1816, 'English', ''], { ...emma, title: 'Emma (app)' }, emma)
    expect(plan.conflicts).toEqual([{ id: 'B1', field: 'title', sheet: 'Emma (sheet)', app: 'Emma (app)' }])
    expect(plan.updates).toEqual([{ id: 'B1', rowNumber: 2, apply: { year: 1816 }, agree: {} }])
  })

  it('skips a value that does not validate, reports it, and applies the rest of the row', () => {
    const plan = one(['B1', '', 'soon', 'Italian', ''], emma, emma)
    expect(plan.updates[0]!.apply).toEqual({ languages: ['Italian'] })
    expect(plan.issues).toEqual([
      { tab: 'Catalog', row: 2, id: 'B1', field: 'Title', value: '', problem: 'is required' },
      { tab: 'Catalog', row: 2, id: 'B1', field: 'Year', value: 'soon', problem: 'must be a whole number' },
    ])
  })
})

describe('a row only some know', () => {
  it('adds a sheet row with no id, to be given one', () => {
    const plan = one(['', ' Persuasion ', '1817', 'English'], null, null)
    expect(plan.inserts).toEqual([{ rowNumber: 2, id: null, values: { title: 'Persuasion', year: 1817, languages: ['English'], borrowed: null } }])
  })

  it('adds a sheet row with an id nobody knows, keeping the id: how a first import reads a sheet', () => {
    expect(one(['B1', 'Emma', 1815, 'English'], null, null).inserts).toEqual([{ rowNumber: 2, id: 'B1', values: emma }])
  })

  it('does not add a new row that does not validate, and says why', () => {
    const plan = one(['', '', 1817], null, null)
    expect(plan.inserts).toEqual([])
    expect(plan.issues).toEqual([{ tab: 'Catalog', row: 2, id: '', field: 'Title', value: '', problem: 'is required; the row was not added' }])
  })

  it('ignores blank rows', () => {
    expect(one(['', ' ', '', ''], null, null)).toMatchObject(nothing)
  })

  it('reports a synced row that is gone from the sheet', () => {
    expect(one(null, emma, emma).gone).toEqual(['B1'])
  })

  it('keeps a row deleted in the sheet but changed in the app since: the app wins and it is pushed again', () => {
    const plan = one(null, { ...emma, year: 1816 }, emma)
    expect(plan.gone).toEqual([])
    expect(plan.unsynced).toEqual(['B1'])
  })

  it('does nothing more about a row already archived for being deleted in the sheet', () => {
    const archiving = defineSchema({ tables: { books: table({ tab: 'Catalog', columns: { title: text('Title'), archived: boolean('Archived') } }) } }).tables.books
    const plan = (archived: boolean) =>
      planPull({
        table: archiving,
        values: [['ID', 'Title', 'Archived']],
        rows: new Map([['B1', { id: 'B1', rev: 2, title: 'Emma', archived }]]),
        base: new Map([['B1', { title: 'Emma', archived }]]),
        limit: 100,
      })
    expect(plan(false).gone).toEqual(['B1'])
    expect(plan(true)).toMatchObject(nothing)
  })

  it('leaves alone a row deleted in the app whose removal the push has not made yet', () => {
    expect(one(['B1', 'Emma, edited', 1815, 'English'], null, emma)).toMatchObject(nothing)
  })

  it('pushes again a row the app has that was never synced, without reading the sheet row', () => {
    const plan = one(['B1', 'Something else', 1], emma, null)
    expect(plan.unsynced).toEqual(['B1'])
    expect(plan.updates).toEqual([])
  })

  it('pushes a row the app has that is neither on the tab nor ever synced', () => {
    expect(one(null, emma, null)).toMatchObject({ ...nothing, unsynced: ['B1'] })
  })

  it('ignores a second row with the same id', () => {
    const plan = planPull({
      table: books,
      values: [HEADER, ['B1', 'Emma', 1815, 'English'], ['B1', 'Emma again', 1900]],
      rows: new Map([['B1', { id: 'B1', rev: 1, ...emma }]]),
      base: new Map([['B1', emma]]),
      limit: 100,
    })
    expect(plan.updates).toEqual([])
    expect(plan.issues[0]).toMatchObject({ row: 3, id: 'B1', problem: 'this id is on an earlier row too; this row is ignored' })
  })
})

describe('the tab itself', () => {
  it('finds columns by header wherever they are, ignoring columns it does not know', () => {
    const plan = planPull({
      table: books,
      values: [['Notes', 'Year', 'ID', 'Borrowed', 'Title', 'Language'], ['mine', 1816, 'B1', '', 'Emma', 'English']],
      rows: new Map([['B1', { id: 'B1', rev: 1, ...emma }]]),
      base: new Map([['B1', emma]]),
      limit: 100,
    })
    expect(plan.idColumn).toBe(2)
    expect(plan.updates[0]!.apply).toEqual({ year: 1816 })
  })

  it('leaves a column alone when its header is missing, and says so', () => {
    const plan = planPull({
      table: books,
      values: [['ID', 'Title', 'Language', 'Borrowed'], ['B1', 'Emma!', 'English', '']],
      rows: new Map([['B1', { id: 'B1', rev: 1, ...emma }]]),
      base: new Map([['B1', emma]]),
      limit: 100,
    })
    expect(plan.updates[0]!.apply).toEqual({ title: 'Emma!' })
    expect(plan.issues).toEqual([{ tab: 'Catalog', row: 0, id: '', field: 'Year', value: '', problem: 'this column is missing, so it is not synced' }])
  })

  it('syncs nothing when the id column is missing: no row could be told from another', () => {
    const plan = planPull({ table: books, values: [['Title'], ['Emma']], rows: new Map([['B1', { id: 'B1', ...emma }]]), base: new Map([['B1', emma]]), limit: 100 })
    expect(plan).toMatchObject({ ...nothing, idColumn: -1, issues: [{ field: 'ID', problem: 'this column is missing; nothing on the tab was synced' }] })
  })

  it('plans no more changes than the limit, and says there is more', () => {
    const values = [HEADER, ...Array.from({ length: 5 }, (_, i) => ['', `Book ${i}`, 2000 + i])]
    const plan = planPull({ table: books, values, rows: new Map(), base: new Map(), limit: 3 })
    expect(plan.inserts.map((insert) => insert.values.title)).toEqual(['Book 0', 'Book 1', 'Book 2'])
    expect(plan.more).toBe(true)
    expect(planPull({ table: books, values, rows: new Map(), base: new Map(), limit: 5 }).more).toBe(false)
  })
})

describe('the users tab', () => {
  it('matches emails whatever their case, and cannot give an id to a row without an email', () => {
    const plan = planPull({
      table: schema.users,
      values: [['Email', 'Name', 'Language', 'Role'], [' Ada@Example.com ', 'Ada L.', 'it', 'admin'], ['', 'Nobody', '', '']],
      rows: new Map([['ada@example.com', { id: 'ada@example.com', rev: 1, name: 'Ada', language: 'it', role: 'admin' }]]),
      base: new Map([['ada@example.com', { name: 'Ada', language: 'it', role: 'admin' }]]),
      limit: 100,
    })
    expect(plan.updates).toEqual([{ id: 'ada@example.com', rowNumber: 2, apply: { name: 'Ada L.' }, agree: {} }])
    expect(plan.inserts).toEqual([])
    expect(plan.issues).toEqual([{ tab: 'Users', row: 3, id: '', field: 'Email', value: '', problem: 'is required' }])
  })
})
