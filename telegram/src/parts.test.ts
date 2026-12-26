import { describe, expect, it } from 'vitest'
import { day, match, num, oneOf, readValue } from './actions/common.ts'
import { isbn } from './actions/georgie.ts'
import { imageType } from './model.ts'
import { peopleOf } from './settings.ts'
import { WORDS, languageOf } from './words.ts'

describe('finding a row by its words', () => {
  const rows = ['Dune', 'Dune Messiah', 'Cent’anni di solitudine', 'La peste'].map((title) => ({ title }))
  const find = (words: string) => match(rows, words, (row) => [row.title]).map((row) => row.title)
  it('prefers the exact name, then all the words, then most of them', () => {
    expect(find('dune')).toEqual(['Dune'])
    expect(find('messiah dune')).toEqual(['Dune Messiah'])
    expect(find('CENT ANNI')).toEqual(['Cent’anni di solitudine'])
    expect(find('la pesta')).toEqual(['La peste'])
    expect(find('solitudini')).toEqual(['Cent’anni di solitudine'])
    // never by letters inside a word
    expect(find('une')).toEqual([])
    expect(find('something else entirely')).toEqual([])
    expect(find(' ')).toEqual([])
  })
})

it('takes the model’s arguments only when they are what they should be', () => {
  expect([day('2026-02-30'), day('yesterday'), day('2026-02-28')]).toEqual(['', '', '2026-02-28'])
  expect([num('12,5'), num('a lot'), num(null), num(0)]).toEqual([12.5, null, null, 0])
  expect([oneOf('cafe', ['Café']), oneOf('', ['']), oneOf('x', ['y'])]).toEqual(['Café', '', ''])
  expect([isbn('978-88-04-66823-7'), isbn('9788804668230'), isbn('080442957X')]).toEqual(['9788804668237', '', '080442957X'])
  expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('image/png')
})

it('reads a written value the ways people write one', () => {
  const date = (words: string) => readValue('date', words, '2026-12-26')
  expect([date('24/12'), date('24.12.25'), date('3-1-2026'), date('2026-12-01')]).toEqual(['2026-12-24', '2025-12-24', '2026-01-03', '2026-12-01'])
  // a day still to come this year is last year's
  expect([date('31/12'), date('31/02'), date('yesterday')]).toEqual(['2025-12-31', null, null])
  const amount = (words: string) => readValue('number', words, '')
  expect([amount('21,50 €'), amount('€ 7'), amount('70%'), amount('12 euro'), amount('half')]).toEqual([21.5, 7, 70, 12, null])
})

it('reads who may use the bot, and never repeats a token when something is wrong', () => {
  expect(peopleOf('[{"telegram":1,"name":" ada ","tokens":{"flax":"pmt_x"}}]')).toEqual([{ telegram: 1, name: 'ada', language: undefined, tokens: { flax: 'pmt_x' } }])
  expect(peopleOf(undefined)).toEqual([])
  for (const wrong of ['[', '{}', '[{"telegram":"1","name":"a"}]', '[{"telegram":1}]', '[{"telegram":1,"name":"a","tokens":{"flax":"hunter2"}}]', '[{"telegram":1,"name":"a","tokens":{"other":"pmt_x"}}]']) {
    expect(() => peopleOf(wrong)).toThrow(/^PEOPLE((?!hunter2).)*$/)
  }
})

it('speaks the person’s language', () => {
  expect([languageOf('es', 'it'), languageOf(undefined, 'it-IT'), languageOf(undefined, 'de'), languageOf(undefined, undefined)]).toEqual(['es', 'it', 'en', 'en'])
  for (const words of Object.values(WORDS)) expect(Object.values(words).every((one) => one !== '')).toBe(true)
})
