import { describe, expect, it } from 'vitest'
import { boolean, date, defineSchema, integer, list, randomId, slugOf, table, text, threeOf, uniqueId, validateRow } from './schema.js'

const books = table({
  tab: 'Catalog',
  columns: {
    title: text('Title', { required: true }),
    year: integer('Year', { check: (year) => (year > 2100 ? 'is too far ahead' : null) }),
    languages: list('Language', { oneOf: ['English', 'Italian'] }),
    borrowed: boolean('Borrowed'),
    loanDate: date('Loan date'),
  },
})

describe('validateRow', () => {
  it('cleans a valid row: trims text, turns blanks into null, drops empty list items', () => {
    const result = validateRow(books, { title: '  1984 ', year: 1950, languages: ['English', ' '], borrowed: false, loanDate: '' })
    expect(result).toEqual({ ok: true, value: { title: '1984', year: 1950, languages: ['English'], borrowed: false, loanDate: null } })
  })

  it('names every field that is wrong', () => {
    const result = validateRow(books, { title: ' ', year: 19.5, languages: ['Klingon'], borrowed: 'yes', loanDate: '2026-02-30', shelf: 'A' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(Object.fromEntries(result.errors.map((e) => [e.field, e.message]))).toEqual({
      shelf: 'is not a field of this table',
      title: 'is required',
      year: 'must be a whole number',
      languages: '"Klingon" is not one of: English, Italian',
      borrowed: 'must be true or false',
      loanDate: 'must be a date written as YYYY-MM-DD',
    })
  })

  it("applies a column's own rule", () => {
    const result = validateRow(books, { title: 'x', year: 3000 })
    expect(result).toEqual({ ok: false, errors: [{ field: 'year', message: 'is too far ahead' }] })
  })

  it('checks only the fields present when partial, and still refuses clearing a required one', () => {
    expect(validateRow(books, { year: 1950 }, { partial: true })).toEqual({ ok: true, value: { year: 1950 } })
    expect(validateRow(books, { title: '' }, { partial: true }).ok).toBe(false)
  })

  it('refuses anything that is not an object of fields', () => {
    expect(validateRow(books, ['x']).ok).toBe(false)
    expect(validateRow(books, null).ok).toBe(false)
  })
})

describe('defineSchema', () => {
  it('names each table after its key and adds the users table, with the app\'s extra columns', () => {
    const schema = defineSchema({ tables: { books }, userColumns: { owner: text('Owner') } })
    expect(schema.tables.books.name).toBe('books')
    expect(schema.tables.books.read).toBe('member')
    expect(Object.keys(schema.users.columns)).toEqual(['name', 'language', 'role', 'owner'])
    expect(schema.users.idHeader).toBe('Email')
  })

  it('takes the users tab\'s own headers, and tabs kept whole', () => {
    const schema = defineSchema({ tables: { books }, userHeaders: { name: 'Owner' }, tabs: { shelves: 'Shelves' } })
    expect(schema.users.columns.name!.header).toBe('Owner')
    expect(schema.users.columns.role!.header).toBe('Role')
    expect(schema.tabs).toEqual({ shelves: 'Shelves' })
    expect(defineSchema({ tables: { books } }).tabs).toEqual({})
    expect(() => defineSchema({ tables: { books }, tabs: { 'my shelves': 'Shelves' } })).toThrow(/tab name/)
  })

  it('refuses names that would not be safe as sql, and names it uses itself', () => {
    expect(() => defineSchema({ tables: { 'my books': books } })).toThrow(/table name/)
    expect(() => defineSchema({ tables: { history: books } })).toThrow(/pomuku's own/)
    expect(() => defineSchema({ tables: { books: table({ tab: 'x', columns: { rev: text('Rev') } }) } })).toThrow(/kept for/)
    expect(() => defineSchema({ tables: { books: table({ tab: 'x', columns: { 'drop table': text('x') } }) } })).toThrow(/column name/)
    expect(() => defineSchema({ tables: { books }, userColumns: { role: text('Role') } })).toThrow(/already has/)
  })
})

describe('ids', () => {
  it('threeOf strips accents, punctuation and leading articles, and pads with X', () => {
    expect(threeOf('The Left Hand of Darkness')).toBe('LEF')
    expect(threeOf('¿Qué es la propiedad?')).toBe('QUE')
    expect(threeOf('1984')).toBe('198')
    expect(threeOf('Il nome della rosa')).toBe('NOM')
    expect(threeOf('Io')).toBe('IOX')
    expect(threeOf('')).toBe('XXX')
  })

  it('slugOf makes a kebab slug', () => {
    expect(slugOf("Olive oil (extra-virgin)")).toBe('olive-oil-extra-virgin')
    expect(slugOf('Crème fraîche')).toBe('creme-fraiche')
  })

  it('uniqueId adds -2, -3 only when the id is taken', async () => {
    const used = new Set(['ORW-198-1950', 'ORW-198-1950-2'])
    const taken = async (id: string) => used.has(id)
    expect(await uniqueId('ECO-NOM-0000', taken)).toBe('ECO-NOM-0000')
    expect(await uniqueId('ORW-198-1950', taken)).toBe('ORW-198-1950-3')
  })

  it('randomId uses an alphabet without look-alike characters', () => {
    const id = randomId('bk', 40)
    expect(id).toMatch(/^bk-[2-9a-hjkmnp-z]{40}$/)
    expect(randomId()).toHaveLength(8)
  })
})
