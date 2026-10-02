/**
 * How a schema's columns are kept in sqlite: the column's name, its type, and
 * a value's form on the way in and out.
 */
import type { Column, RowOf, Table } from './schema.js'
import type { SqlValue } from './db/types.js'

/** `bestBefore` → `best_before`. */
export function dbName(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

export function sqlType(column: Column<any>): string {
  switch (column.kind) {
    case 'integer':
    case 'boolean':
      return 'INTEGER'
    case 'number':
      return 'REAL'
    default:
      return 'TEXT'
  }
}

export function encode(column: Column<any>, value: unknown): SqlValue {
  if (value === null || value === undefined) return null
  switch (column.kind) {
    case 'boolean':
      return value ? 1 : 0
    case 'list':
    case 'json':
      return JSON.stringify(value)
    default:
      return value as SqlValue
  }
}

export function decode(column: Column<any>, raw: SqlValue | undefined): unknown {
  if (raw === null || raw === undefined) return null
  switch (column.kind) {
    case 'boolean':
      return raw === 1
    case 'list':
    case 'json':
      return JSON.parse(String(raw))
    default:
      return raw
  }
}

/** A database row as the api returns it. */
export function fromDb<T extends Table>(table: T, raw: Record<string, SqlValue>): RowOf<T> {
  const row: Record<string, unknown> = { id: raw.id, rev: raw.rev, updatedAt: raw.updated_at }
  for (const [key, column] of Object.entries(table.columns)) row[key] = decode(column, raw[dbName(key)])
  return row as RowOf<T>
}
