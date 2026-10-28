import { expect, it } from 'vitest'
import { strings } from './strings'

/** Every key, as `items.add`, of a language's strings. */
const keys = (tree: object, prefix = ''): string[] =>
  Object.entries(tree).flatMap(([key, value]) => (typeof value === 'object' ? keys(value, `${prefix}${key}.`) : [`${prefix}${key}`])).sort()

it('has the same words in every language', () => {
  expect(keys(strings.it)).toEqual(keys(strings.en))
  expect(keys(strings.es)).toEqual(keys(strings.en))
})
