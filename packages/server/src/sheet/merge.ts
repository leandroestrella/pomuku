/**
 * What a pull has to do with one tab, worked out without touching anything.
 *
 * Each sheet row is compared, field by field, with the database and with the
 * snapshot: the values the sheet and the database agreed on at the last sync.
 * The snapshot is what tells an edit made in the sheet from an edit made in
 * the app (a three-way merge):
 *
 *   sheet changed, app didn't      → the sheet's value goes to the database
 *   both changed, to the same      → nothing to do but remember they agree
 *   both changed, differently      → the app wins; the push logs the sheet's value as it overwrites it
 *   only the app changed           → nothing; the push will write it
 *   a value that doesn't validate  → skipped and reported
 *   a row with no id               → a new row; it gets an id
 *   a row with an unknown id       → a new row, keeping the id typed
 *   a synced row gone from the tab → deleted in the sheet
 */
import type { FieldError, Table } from '../schema.js'
import { headerIndex, readCell, type Cell } from './cells.js'

export interface Issue {
  tab: string
  /** The row's number in the sheet, 0 for a problem with the tab itself. */
  row: number
  id: string
  field: string
  value: string
  problem: string
}

export interface PullInput {
  table: Table
  /** The tab's header row, then its rows from `firstRow` on: the whole tab, or a part of it. */
  values: Cell[][]
  /** The sheet's row number of the first row after the header; 2 for the whole tab. */
  firstRow?: number
  /**
   * Every id on the tab, at the first row it's on, for a pull of part of a
   * tab: it tells a row repeated from an earlier part, and a row gone from the
   * tab. Without it, the rows in `values` are taken to be the whole tab.
   */
  onTab?: Map<string, number>
  /** The database's rows, by id: those of the rows in `values`, and of any synced row that isn't on the tab. */
  rows: Map<string, Record<string, unknown>>
  /** The snapshot: each row's fields as last synced, by id, for the same rows. */
  base: Map<string, Record<string, unknown>>
  /** The most row changes to plan in one run. */
  limit: number
}

export interface PullPlan {
  /** Position of the id column in the tab, -1 when its header is missing. */
  idColumn: number
  /** Rows the sheet changed: `apply` goes to the database, `agree` only updates the snapshot. */
  updates: { id: string; rowNumber: number; apply: Record<string, unknown>; agree: Record<string, unknown> }[]
  conflicts: { id: string; field: string; sheet: unknown; app: unknown }[]
  /** New rows; `id` is null when the sheet row has none yet. */
  inserts: { rowNumber: number; id: string | null; values: Record<string, unknown> }[]
  /** Synced rows no longer in the tab. */
  gone: string[]
  /** Rows whose copy in the app has to be pushed again: never synced, or changed in the app and deleted in the sheet. */
  unsynced: string[]
  issues: Issue[]
  /** Whether changes were left for the next run. */
  more: boolean
}

/**
 * Whether two values of a field are the same. Most are text, numbers or
 * nothing, told apart at once; only lists and json are compared by their text.
 * A pull compares every cell of a tab, so this runs thousands of times inside
 * the little cpu a request gets.
 */
export function same(a: unknown, b: unknown): boolean {
  const x = a ?? null
  const y = b ?? null
  if (x === y) return true
  if (x === null || y === null || typeof x !== 'object' || typeof y !== 'object') return false
  return JSON.stringify(x) === JSON.stringify(y)
}
const shown = (cell: Cell) => (cell === null || cell === undefined ? '' : String(cell))

export function planPull({ table, values, firstRow = 2, onTab, rows, base, limit }: PullInput): PullPlan {
  const plan: PullPlan = { idColumn: -1, updates: [], conflicts: [], inserts: [], gone: [], unsynced: [], issues: [], more: false }
  const [header, ...sheetRows] = values
  const headers = headerIndex(header)
  const issue = (row: number, id: string, field: string, value: Cell, problem: string) =>
    plan.issues.push({ tab: table.tab, row, id, field, value: shown(value), problem })

  plan.idColumn = headers.get(table.idHeader) ?? -1
  if (plan.idColumn === -1) {
    issue(0, '', table.idHeader, '', 'this column is missing; nothing on the tab was synced')
    return plan
  }
  // a column whose header is missing is left alone, as if nobody had touched it
  const columns = Object.entries(table.columns).flatMap(([key, column]) => {
    const position = headers.get(column.header)
    if (position === undefined) issue(0, '', column.header, '', 'this column is missing, so it is not synced')
    return position === undefined ? [] : [{ key, column, position }]
  })

  let changes = 0
  const room = () => {
    if (changes < limit) return ++changes
    plan.more = true
    return 0
  }
  const seen = new Set<string>()

  sheetRows.forEach((cells, index) => {
    const rowNumber = index + firstRow
    const typed = shown(cells[plan.idColumn]).trim()
    const id = typed && table.cleanId ? table.cleanId(typed) : typed
    if (!id && columns.every(({ position }) => shown(cells[position]).trim() === '')) return

    if (id) {
      if (seen.has(id) || (onTab && onTab.get(id) !== rowNumber)) return issue(rowNumber, id, table.idHeader, id, 'this id is on an earlier row too; this row is ignored')
      seen.add(id)
    }
    const mine = id ? rows.get(id) : undefined
    const was = id ? base.get(id) : undefined

    if (!mine) {
      // deleted in the app, and the push hasn't removed it from the sheet yet
      if (was) return
      if (!id && table.idGiven) return issue(rowNumber, '', table.idHeader, '', 'is required')
      const row: Record<string, unknown> = {}
      const errors: (FieldError & { cell: Cell })[] = []
      for (const [key, column] of Object.entries(table.columns)) {
        const position = headers.get(column.header)
        const cell = position === undefined ? null : cells[position]
        const result = readCell(column, cell)
        if ('message' in result) errors.push({ field: column.header, message: result.message, cell })
        else row[key] = result.value
      }
      if (errors.length) return errors.forEach((error) => issue(rowNumber, id, error.field, error.cell, `${error.message}; the row was not added`))
      if (room()) plan.inserts.push({ rowNumber, id: id || null, values: row })
      return
    }
    if (!was) {
      plan.unsynced.push(id)
      return
    }

    const apply: Record<string, unknown> = {}
    const agree: Record<string, unknown> = {}
    const conflicts: PullPlan['conflicts'] = []
    for (const { key, column, position } of columns) {
      const result = readCell(column, cells[position])
      if ('message' in result) {
        issue(rowNumber, id, column.header, cells[position], result.message)
        continue
      }
      const theirs = result.value
      if (same(theirs, was[key])) continue
      if (same(theirs, mine[key])) agree[key] = theirs
      else if (same(mine[key], was[key])) apply[key] = theirs
      else conflicts.push({ id, field: key, sheet: theirs, app: mine[key] })
    }
    if (Object.keys(apply).length || Object.keys(agree).length || conflicts.length) {
      if (!room()) return
      if (Object.keys(apply).length || Object.keys(agree).length) plan.updates.push({ id, rowNumber, apply, agree })
      plan.conflicts.push(...conflicts)
    }
  })

  const fields = Object.keys(table.columns)
  const archives = table.columns.archived?.kind === 'boolean'
  const present = (id: string) => (onTab ? onTab.has(id) : seen.has(id))
  for (const [id, was] of base) {
    const mine = rows.get(id)
    if (present(id) || !mine) continue
    // changed in the app since the last sync: the app's copy wins and goes back to the sheet
    if (fields.some((key) => !same(mine[key], was[key]))) plan.unsynced.push(id)
    // already archived for having been deleted in the sheet: nothing more to do, at any later pull
    else if (archives && mine.archived === true) continue
    else if (room()) plan.gone.push(id)
  }
  // in the database, but never synced and not on the tab: it still has to go there
  for (const id of rows.keys()) {
    if (!present(id) && !base.has(id)) plan.unsynced.push(id)
  }
  return plan
}
