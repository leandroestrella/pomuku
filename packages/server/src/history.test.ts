import { describe, expect, it } from 'vitest'
import { actionOf, diffFields, historyText } from './history.js'

const fields = ['title', 'languages', 'borrowed', 'year']

describe('diffFields', () => {
  it('lists every non-empty field of a new row', () => {
    expect(diffFields(null, { title: '1984', languages: ['English', 'Italian'], borrowed: false, year: null }, fields))
      .toBe('title: 1984; languages: English, Italian; borrowed: false')
  })

  it('lists only what changed on an update, before → after', () => {
    const before = { title: '1984', languages: ['English'], borrowed: false, year: null }
    const after = { title: '1984', languages: ['English'], borrowed: true, year: 1950 }
    expect(diffFields(before, after, fields)).toBe('borrowed: false → true; year:  → 1950')
  })

  it('lists what a deleted row held', () => {
    expect(diffFields({ title: '1984', year: 1950 }, null, fields)).toBe('title: 1984; year: 1950')
  })

  it('is empty when nothing changed', () => {
    expect(diffFields({ title: 'a', languages: ['x'] }, { title: 'a', languages: ['x'] }, fields)).toBe('')
  })
})

it('historyText writes values the way a person would retype them', () => {
  expect(historyText(null)).toBe('')
  expect(historyText(['a', 'b'])).toBe('a, b')
  expect(historyText({ amount: 3 })).toBe('{"amount":3}')
  expect(historyText(0)).toBe('0')
})

it('actionOf names the change from which sides exist', () => {
  expect(actionOf(null, {})).toBe('create')
  expect(actionOf({}, {})).toBe('update')
  expect(actionOf({}, null)).toBe('delete')
})
