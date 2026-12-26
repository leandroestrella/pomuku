/** What the actions share: reading the model's arguments, finding a row by its words, and laying out a change. */
import type { JsonSchema } from '../model.ts'
import type { AppName, Language } from '../settings.ts'
import { escape } from '../telegram.ts'
import type { Kit, Outcome } from './types.ts'

export const EMOJI: Record<AppName, string> = { georgie: '📚', linkulino: '💰', flax: '🧵', cibetti: '🦉' }

// --- the model's arguments: never trusted to be what was asked for -------------

export const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '')
export const list = (value: unknown): string[] => (Array.isArray(value) ? value : value ? [value] : []).map(str).filter(Boolean)

export function num(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.replace(',', '.')) : Number.NaN
  return Number.isFinite(number) ? number : null
}

/** A real day written YYYY-MM-DD, or ''. */
export function day(value: unknown): string {
  const text = str(value)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return ''
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : ''
}

/** The one of `allowed` a value names, whatever its case and accents; '' for none. */
export const oneOf = (value: unknown, allowed: readonly string[]): string => {
  const wanted = plain(str(value))
  return wanted ? (allowed.find((one) => plain(one) === wanted) ?? '') : ''
}

// --- the arguments' description ---------------------------------------------------

export const text = (description: string): JsonSchema => ({ type: 'string', description })
export const number = (description: string): JsonSchema => ({ type: 'number', description })
export const date = (description: string): JsonSchema => ({ type: 'string', description: `${description}, as YYYY-MM-DD` })
/** One of a list, or free text while the list is empty: the model refuses an empty choice. */
export const choice = (description: string, options: readonly string[]): JsonSchema =>
  options.length ? { type: 'string', enum: [...options], description } : text(description)
export const texts = (description: string, options: readonly string[] = []): JsonSchema => ({ type: 'array', description, items: choice('one of them', options) })
export const object = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema =>
  ({ type: 'object', properties, ...(required.length ? { required } : {}) })

// --- finding a row ------------------------------------------------------------------

/** Text as it's compared: no case, accents or punctuation. */
export const plain = (words: string): string =>
  words.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * How well a word someone wrote fits one in a row: whole, as its beginning, or
 * but for the last letter, which is how plurals and slips differ. Never as
 * letters in the middle: "tè" is not on a list that says "latte".
 */
function fit(term: string, word: string): number {
  if (word === term) return 1
  if (term.length >= 3 && word.startsWith(term)) return 0.9
  return term.length >= 4 && Math.abs(word.length - term.length) <= 1 && word.startsWith(term.slice(0, -1)) ? 0.8 : 0
}

/**
 * The rows a few words name: the ones that fit most of the words best, as long
 * as half of them fit. With `exact`, a row one of whose texts is just those
 * words wins over the rest: "dune" means "dune", not "dune messiah".
 */
export function match<T>(rows: T[], words: string, textsOf: (row: T) => (string | null)[], exact = true): T[] {
  const wanted = plain(words)
  if (!wanted) return []
  const terms = wanted.split(' ')
  const read = rows.map((row) => ({ row, texts: textsOf(row).map((one) => plain(one ?? '')) }))
  const same = exact ? read.filter(({ texts }) => texts.includes(wanted)) : []
  if (same.length) return same.map(({ row }) => row)
  const scored = read.map(({ row, texts }) => {
    const inRow = texts.join(' ').split(' ')
    const fits = terms.map((term) => Math.max(...inRow.map((word) => fit(term, word))))
    return { row, count: fits.filter(Boolean).length, score: fits.reduce((sum, one) => sum + one, 0) }
  })
  const best = Math.max(0, ...scored.map(({ score }) => score))
  return scored.filter(({ count, score }) => count > 0 && count * 2 >= terms.length && score === best).map(({ row }) => row)
}

const CHOICES = 8

/** Goes on with the one row found; with several, has the person tap theirs. `rows` is every row a tap may name. */
export async function theOne<T extends { id: string }>(
  kit: Kit,
  options: { rows: T[]; found: T[]; words: string; label: (row: T) => string },
  then: (row: T) => Outcome | Promise<Outcome>,
): Promise<Outcome> {
  const { rows, found, words, label } = options
  const picked = kit.picked ? rows.find((row) => row.id === kit.picked) : undefined
  if (picked) return then(picked)
  if (!found.length) return { say: escape(kit.t.nothing(words)) }
  if (found.length === 1) return then(found[0]!)
  const left = found.length - CHOICES
  return { choose: left > 0 ? `${kit.t.which} ${kit.t.more(left)}` : kit.t.which, options: found.slice(0, CHOICES).map((row) => ({ id: row.id, label: label(row) })) }
}

// --- laying out ----------------------------------------------------------------------

export type Line = [label: string, value: string | number | null | undefined]

/** `💰 linkulino · new expense`, then a line for each value there is. */
export function card(app: AppName, title: string, lines: Line[], notes: string[] = []): string {
  const shown = lines.filter(([, value]) => value !== null && value !== undefined && value !== '')
  return [
    `${EMOJI[app]} <b>${app}</b> · ${title}`,
    '',
    ...shown.map(([label, value]) => `${label}${/\p{L}/u.test(label) ? ':' : ''} <b>${escape(String(value))}</b>`),
    ...(notes.length ? ['', ...notes.map(escape)] : []),
  ].join('\n')
}

/** English dates the way round the other two languages have them. */
const localeOf = (language: Language) => (language === 'en' ? 'en-GB' : language)

export const money = (amount: number | null, language: Language) =>
  amount === null ? '—' : new Intl.NumberFormat(localeOf(language), { style: 'currency', currency: 'EUR' }).format(amount)

export const shortDay = (date: string | null, language: Language) =>
  date && day(date) ? new Intl.DateTimeFormat(localeOf(language), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)) : ''
