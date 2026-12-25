/**
 * Reading and writing a table's rows.
 *
 * Every write is one transaction of three statements: the row, its history
 * entry, and an outbox entry for the sheet push. The second and third only
 * happen if the first changed a row, so a save that lost a race (someone else
 * saved the row in between) leaves no trace and is refused as outdated.
 */
import type { Database, SqlValue, Statement } from './db/types.js'
import { actionOf, diffFields, type HistoryEntry } from './history.js'
import { randomId, uniqueId, validateRow, validateValue, type ColumnKind, type FieldError, type InputOf, type RowOf, type Table } from './schema.js'
import { dbName, encode, fromDb, reader } from './sql.js'

/** An error with the http status it should be answered with. */
export class ApiError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 502 | 503
  details?: unknown
  constructor(status: ApiError['status'], message: string, details?: unknown) {
    super(message)
    this.status = status
    this.details = details
  }
}

export interface Writer {
  name: string
  kind: HistoryEntry['actorKind']
}

/** A row that changed, for whatever runs after the answer. */
export interface Change {
  entity: string
  id: string
  op: 'upsert' | 'delete'
}

/** The kinds of column a page of rows can be narrowed by: one value each, compared as it is. */
export const FILTERABLE: readonly ColumnKind[] = ['text', 'integer', 'number', 'boolean', 'date']

export interface PageOptions {
  /** How many rows, at most. */
  limit: number
  /** The id of the last row of the page before; the page starts after it. */
  after?: string
  /** Only the rows whose fields equal these values; null matches an empty field. */
  where?: Record<string, unknown>
}

export interface Page<Row> {
  rows: Row[]
  /** What to send as `after` for the next page; null on the last one. */
  next: string | null
}

export interface StoreContext {
  db: Database
  writer: Writer | null
  now: () => Date
  /** Filled as writes happen. */
  changes: Change[]
}

function invalid(errors: FieldError[]): ApiError {
  const summary = errors.map((e) => (e.field ? `${e.field} ${e.message}` : e.message)).join('; ')
  return new ApiError(422, summary, errors)
}

/** Whether a write failed because the row's id is already in the table (d1 and node's sqlite word it alike). */
const idTaken = (error: unknown) => /UNIQUE constraint failed: \w+\.id\b/.test(String((error as Error)?.message ?? error))

const marks = (count: number) => Array.from({ length: count }, () => '?').join(', ')

/** The history and outbox entries of a write, each made only if the statement before it changed a row. */
function trail(entry: HistoryEntry, change: Change, requestId: string | null = null): Statement[] {
  return [
    {
      sql: `INSERT INTO history (at, actor, actor_kind, action, entity, entity_id, label, changes, request_id)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0`,
      params: [entry.at, entry.actor, entry.actorKind, entry.action, entry.entity, entry.entityId, entry.label, entry.changes, requestId],
    },
    {
      sql: 'INSERT INTO outbox (entity, entity_id, op, at) SELECT ?, ?, ?, ? WHERE changes() > 0',
      params: [change.entity, change.id, change.op, entry.at],
    },
  ]
}

export function store<T extends Table>(context: StoreContext, table: T) {
  type Row = RowOf<T>
  type Input = InputOf<T['columns']>
  const { db } = context
  const fields = Object.keys(table.columns)

  function writer(): Writer {
    if (!context.writer) throw new ApiError(401, 'sign in to change anything')
    return context.writer
  }

  function entryFor(id: string, before: Row | null, after: Row | null): HistoryEntry {
    const who = writer()
    const shown = (after ?? before) as Record<string, unknown>
    return {
      at: context.now().toISOString(),
      actor: who.name,
      actorKind: who.kind,
      action: actionOf(before, after),
      entity: table.name,
      entityId: id,
      label: table.label?.(shown) || id,
      changes: diffFields(before, after, fields),
    }
  }

  async function get(id: string): Promise<Row | null> {
    const result = await db.query(`SELECT * FROM ${table.name} WHERE id = ?`, [id])
    return result.rows[0] ? fromDb(table, result.rows[0]) : null
  }

  async function list(): Promise<Row[]> {
    const result = await db.query(`SELECT * FROM ${table.name} ORDER BY id`)
    return result.rows.map(reader(table))
  }

  /**
   * A page of rows, in id order. Each page is found from the id it starts
   * after, so reading the tenth page costs no more than the first, and rows
   * added or removed in between don't shift the pages still to come.
   */
  async function page(options: PageOptions): Promise<Page<Row>> {
    const conditions: string[] = []
    const params: SqlValue[] = []
    if (options.after !== undefined) {
      conditions.push('id > ?')
      params.push(options.after)
    }
    const errors: FieldError[] = []
    for (const [key, raw] of Object.entries(options.where ?? {})) {
      const column = table.columns[key]
      if (key === 'id') {
        conditions.push('id = ?')
        params.push(String(raw))
        continue
      }
      if (!column) {
        errors.push({ field: key, message: 'is not a field of this table' })
        continue
      }
      if (!FILTERABLE.includes(column.kind)) {
        errors.push({ field: key, message: 'is a list or json field, which rows cannot be narrowed by' })
        continue
      }
      // checked as a save would be, less what a save requires: null finds the empty ones
      const checked = raw === null ? { value: null } : validateValue({ ...column, required: false, check: undefined }, raw)
      if ('message' in checked) errors.push({ field: key, message: checked.message })
      else if (checked.value === null) conditions.push(`${dbName(key)} IS NULL`)
      else {
        conditions.push(`${dbName(key)} = ?`)
        params.push(encode(column, checked.value))
      }
    }
    if (errors.length) throw invalid(errors)
    const filter = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    // one row more than asked tells whether there's a next page
    const result = await db.query(`SELECT * FROM ${table.name} ${filter} ORDER BY id LIMIT ?`, [...params, options.limit + 1])
    const read = reader(table)
    const rows = result.rows.slice(0, options.limit).map(read)
    return { rows, next: result.rows.length > options.limit ? rows[rows.length - 1]!.id : null }
  }

  /**
   * Adds a row. `id` is only for tables whose id is given, not minted (a
   * user's email). With `requestId`, a request that was already carried out
   * adds nothing and gets the row it made the first time.
   */
  async function create(input: unknown, options: { id?: string; requestId?: string } = {}): Promise<Row> {
    writer()
    const checked = validateRow(table, input)
    if (!checked.ok) throw invalid(checked.errors)
    if (options.requestId) {
      const made = await db.query<{ entity_id: string }>('SELECT entity_id FROM history WHERE request_id = ? AND entity = ?', [options.requestId, table.name])
      const row = made.rows[0] ? await get(made.rows[0].entity_id) : null
      if (row) return row
    }
    const values = checked.value as Input
    const taken = async (candidate: string) => (await db.query(`SELECT 1 FROM ${table.name} WHERE id = ?`, [candidate])).rows.length > 0
    const mint = async () => uniqueId(table.id ? await table.id({ row: values, taken }) : randomId(), taken)

    if (options.id !== undefined && (await taken(options.id))) throw new ApiError(409, `${options.id} already exists`)
    // two saves at the same moment can both find a minted id free; the one
    // whose insert loses mints again, and gets the next free id
    for (let attempt = 1; ; attempt++) {
      const id = options.id ?? (await mint())
      const at = context.now().toISOString()
      const after = { id, rev: 1, updatedAt: at, ...values } as Row
      const columns = ['id', ...fields.map(dbName), 'rev', 'updated_at']
      const params: SqlValue[] = [id, ...fields.map((key) => encode(table.columns[key]!, (values as Record<string, unknown>)[key])), 1, at]
      const change: Change = { entity: table.name, id, op: 'upsert' }
      try {
        await db.batch([
          { sql: `INSERT INTO ${table.name} (${columns.join(', ')}) VALUES (${marks(columns.length)})`, params },
          ...trail({ ...entryFor(id, null, after), at }, change, options.requestId ?? null),
        ])
      } catch (error) {
        if (!idTaken(error)) throw error
        if (options.id !== undefined) throw new ApiError(409, `${id} already exists`)
        if (attempt >= 5) throw error
        continue
      }
      context.changes.push(change)
      return after
    }
  }

  /**
   * Changes the given fields of a row. With `rev`, the save is refused when
   * the row has been saved since the copy it was made from.
   */
  async function update(id: string, input: unknown, rev?: number): Promise<Row> {
    writer()
    const checked = validateRow(table, input, { partial: true })
    if (!checked.ok) throw invalid(checked.errors)
    const before = await get(id)
    if (!before) throw new ApiError(404, `no ${table.name} row with id ${id}`)
    if (rev !== undefined && rev !== before.rev) throw new ApiError(409, 'this row has changed since you opened it', { row: before })

    const patch = checked.value as Record<string, unknown>
    const at = context.now().toISOString()
    const after = { ...before, ...patch, rev: before.rev + 1, updatedAt: at } as Row
    const entry = { ...entryFor(id, before, after), at }
    if (!entry.changes) return before

    const changed = Object.keys(patch)
    const assignments = [...changed.map((key) => `${dbName(key)} = ?`), 'rev = rev + 1', 'updated_at = ?']
    const params: SqlValue[] = [...changed.map((key) => encode(table.columns[key]!, patch[key])), at, id, before.rev]
    const change: Change = { entity: table.name, id, op: 'upsert' }
    const [written] = await db.batch([
      { sql: `UPDATE ${table.name} SET ${assignments.join(', ')} WHERE id = ? AND rev = ?`, params },
      ...trail(entry, change),
    ])
    if (!written || written.changes === 0) throw new ApiError(409, 'this row was saved by someone else just now', { row: await get(id) })
    context.changes.push(change)
    return after
  }

  async function remove(id: string, rev?: number): Promise<void> {
    writer()
    const before = await get(id)
    if (!before) throw new ApiError(404, `no ${table.name} row with id ${id}`)
    if (rev !== undefined && rev !== before.rev) throw new ApiError(409, 'this row has changed since you opened it', { row: before })
    const change: Change = { entity: table.name, id, op: 'delete' }
    const [written] = await db.batch([
      { sql: `DELETE FROM ${table.name} WHERE id = ? AND rev = ?`, params: [id, before.rev] },
      ...trail(entryFor(id, before, null), change),
    ])
    if (!written || written.changes === 0) throw new ApiError(409, 'this row was saved by someone else just now', { row: await get(id) })
    context.changes.push(change)
  }

  return { get, list, page, create, update, remove }
}

export type Store<T extends Table> = ReturnType<typeof store<T>>
