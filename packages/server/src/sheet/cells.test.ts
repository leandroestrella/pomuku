import { describe, expect, it } from 'vitest'
import { boolean, date, integer, json, list, number, text } from '../schema.js'
import { a1, columnLetter, dayOfSerial, headerIndex, readCell, serialOfDay, toCell } from './cells.js'

describe('readCell', () => {
  it('reads text, whatever the sheet made of what was typed', () => {
    expect(readCell(text('T'), '  1984 ')).toEqual({ value: '1984' })
    expect(readCell(text('T'), 1984)).toEqual({ value: '1984' })
    expect(readCell(text('T'), true)).toEqual({ value: 'TRUE' })
    expect(readCell(text('T'), '')).toEqual({ value: null })
    expect(readCell(text('T'), undefined)).toEqual({ value: null })
  })

  it('reads numbers typed as numbers or as text, with a comma or a point', () => {
    expect(readCell(integer('N'), 1950)).toEqual({ value: 1950 })
    expect(readCell(integer('N'), ' 1950 ')).toEqual({ value: 1950 })
    expect(readCell(number('N'), '2,5')).toEqual({ value: 2.5 })
    expect(readCell(integer('N'), 'circa 1950')).toEqual({ message: 'must be a whole number' })
    expect(readCell(integer('N'), 2.5)).toEqual({ message: 'must be a whole number' })
  })

  it('reads a checkbox, and the words people type for one', () => {
    expect(readCell(boolean('B'), true)).toEqual({ value: true })
    expect(readCell(boolean('B'), 'Yes')).toEqual({ value: true })
    expect(readCell(boolean('B'), 'sì')).toEqual({ value: true })
    expect(readCell(boolean('B'), 0)).toEqual({ value: false })
    expect(readCell(boolean('B'), 'FALSE')).toEqual({ value: false })
    expect(readCell(boolean('B'), 'maybe')).toEqual({ message: 'must be true or false' })
  })

  it("reads a date as the sheet's day count or as YYYY-MM-DD text", () => {
    expect(readCell(date('D'), 46297)).toEqual({ value: '2026-10-02' })
    expect(readCell(date('D'), '2026-10-02')).toEqual({ value: '2026-10-02' })
    expect(readCell(date('D'), '2/10/26')).toEqual({ message: 'must be a date written as YYYY-MM-DD' })
  })

  it('reads a list from comma-separated text, and json from its text', () => {
    expect(readCell(list('L'), 'English,  Italian ,')).toEqual({ value: ['English', 'Italian'] })
    expect(readCell(list('L', { oneOf: ['English'] }), 'English, Klingon')).toEqual({ message: '"Klingon" is not one of: English' })
    expect(readCell(json('J'), '{"a":1}')).toEqual({ value: { a: 1 } })
  })

  it("applies the column's own rules", () => {
    expect(readCell(text('T', { required: true }), ' ')).toEqual({ message: 'is required' })
  })
})

it('toCell writes values the way a person would have typed them', () => {
  expect(toCell(text('T'), null)).toBe('')
  expect(toCell(text('T'), '=SUM(A1)')).toBe('=SUM(A1)')
  expect(toCell(integer('N'), 1950)).toBe(1950)
  expect(toCell(boolean('B'), false)).toBe(false)
  expect(toCell(list('L'), ['English', 'Italian'])).toBe('English, Italian')
  expect(toCell(json('J'), { a: 1 })).toBe('{"a":1}')
})

it('toCell writes a day as the sheet\'s own day count, so the cell is a date', () => {
  expect(toCell(date('D'), '2026-10-02')).toBe(46297)
  expect(toCell(date('D'), null)).toBe('')
  expect([serialOfDay('1899-12-31'), serialOfDay('2024-02-29')].map(dayOfSerial)).toEqual(['1899-12-31', '2024-02-29'])
})

it('every value survives the trip to a cell and back', () => {
  const cases: [ReturnType<typeof text>, unknown][] = [
    [text('T'), 'a, b'], [integer('N') as any, 7], [number('N') as any, 2.5], [boolean('B') as any, true], [boolean('B') as any, false],
    [date('D') as any, '2026-10-02'], [list('L') as any, ['a', 'b']], [json('J') as any, { a: [1, 2] }],
  ]
  for (const [column, value] of cases) expect(readCell(column, toCell(column, value))).toEqual({ value })
})

it('names columns and ranges as the sheet does', () => {
  expect([0, 25, 26, 27, 701, 702].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
  expect(a1('Catalog')).toBe("'Catalog'")
  expect(a1("Leandro's books", 'C5')).toBe("'Leandro''s books'!C5")
  expect(dayOfSerial(1)).toBe('1899-12-31')
})

it('finds headers by name, trimmed, the first of two alike winning', () => {
  expect([...headerIndex([' ID ', 'Title', '', null, 'Title'])]).toEqual([['ID', 0], ['Title', 1]])
  expect(headerIndex(undefined).size).toBe(0)
})
