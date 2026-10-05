/**
 * A value's form in a sheet cell, both ways. Cells are read unformatted, so a
 * checkbox arrives as true or false, a number as a number, and a date as the
 * sheet's day count; whatever a person typed instead arrives as text and is
 * read as generously as it can be, then checked by the schema's own rules.
 */
import { validateValue, type Column } from '../schema.js'

export type Cell = string | number | boolean | null | undefined

const TRUE = ['true', 'yes', 'y', '1', 'x', 'sì', 'si', 'sí']
const FALSE = ['false', 'no', 'n', '0']

/** A sheet's day count (days since 30 december 1899) as `YYYY-MM-DD`. */
export function dayOfSerial(serial: number): string {
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10)
}

/** `YYYY-MM-DD` as a sheet's day count: what a date cell holds. */
export function serialOfDay(day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000)
}

/**
 * A value as the cell that holds it. A day is the sheet's own day count, so
 * the cell is a date a person can sort, filter and reckon with, not text that
 * looks like one.
 */
export function toCell(column: Column<any>, value: unknown): string | number | boolean {
  if (value === null || value === undefined) return ''
  switch (column.kind) {
    case 'date':
      return serialOfDay(value as string)
    case 'list':
      return (value as string[]).join(', ')
    case 'json':
      return JSON.stringify(value)
    default:
      return value as string | number | boolean
  }
}

/** A cell as the value it most likely means; what it can't make sense of is left for the schema to refuse. */
function fromCell(column: Column<any>, cell: Cell): unknown {
  if (cell === null || cell === undefined) return null
  const text = typeof cell === 'string' ? cell.trim() : cell
  if (text === '') return null
  switch (column.kind) {
    case 'text':
      return typeof text === 'boolean' ? (text ? 'TRUE' : 'FALSE') : String(text)
    case 'integer':
    case 'number': {
      if (typeof text !== 'string') return text
      const parsed = Number(text.replace(',', '.'))
      return Number.isNaN(parsed) ? text : parsed
    }
    case 'boolean': {
      if (typeof text === 'boolean') return text
      const word = String(text).toLowerCase()
      return TRUE.includes(word) ? true : FALSE.includes(word) ? false : text
    }
    case 'date':
      return typeof text === 'number' ? dayOfSerial(text) : text
    case 'list':
      return String(text).split(',').map((item) => item.trim()).filter(Boolean)
    case 'json':
      if (typeof text !== 'string') return text
      try {
        return JSON.parse(text)
      } catch {
        return text
      }
  }
}

/** A cell read and checked against its column: the value, or what's wrong with it. */
export function readCell(column: Column<any>, cell: Cell): { value: unknown } | { message: string } {
  return validateValue(column, fromCell(column, cell))
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let letters = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters
  return letters
}

/** A range in a tab, `'Tab name'!C5`; the whole tab when no range is given. */
export function a1(tab: string, range?: string): string {
  const quoted = `'${tab.replace(/'/g, "''")}'`
  return range ? `${quoted}!${range}` : quoted
}

/** Where each header sits in a tab's first row. Headers are matched exactly, after trimming. */
export function headerIndex(header: Cell[] | undefined): Map<string, number> {
  const index = new Map<string, number>()
  ;(header ?? []).forEach((cell, position) => {
    const name = String(cell ?? '').trim()
    if (name && !index.has(name)) index.set(name, position)
  })
  return index
}
