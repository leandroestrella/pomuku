/**
 * The database's tables, generated from the schema.
 *
 * A snapshot lists every table with its columns. Comparing two snapshots gives
 * the sql that takes a database from one to the other. The older snapshot comes
 * either from the database itself (`migrate`, used by tests and by a node host
 * at start-up) or from the snapshot file kept next to an app's migrations
 * (`nextMigration`, which writes the files `wrangler d1 migrations apply` runs).
 *
 * Migrations only ever add. A table or column the schema no longer has is
 * left in place and reported, never dropped: the data in it may still matter,
 * and removing it is a decision to take by hand.
 */
import type { Database } from './db/types.js'
import type { Schema, Table } from './schema.js'
import { dbName, sqlType } from './sql.js'

export interface Snapshot {
  version: 1
  /** table → column → its definition, in the order they're created */
  tables: Record<string, Record<string, string>>
  /** index name → what it's on, `sessions (email)` */
  indexes?: Record<string, string>
}

const SYSTEM: Snapshot['tables'] = {
  sessions: {
    token_hash: 'TEXT PRIMARY KEY',
    email: 'TEXT NOT NULL',
    created_at: 'TEXT NOT NULL',
    expires_at: 'TEXT NOT NULL',
  },
  tokens: {
    id: 'TEXT PRIMARY KEY',
    name: 'TEXT NOT NULL',
    secret_hash: 'TEXT NOT NULL',
    scope: 'TEXT NOT NULL',
    created_at: 'TEXT NOT NULL',
    created_by: 'TEXT NOT NULL',
    last_used_on: 'TEXT',
    revoked_at: 'TEXT',
    // the rows a token's requests wrote on the day named: what its daily limit is held to
    written_on: 'TEXT',
    rows_written: 'INTEGER NOT NULL DEFAULT 0',
  },
  // seq is sqlite's own row number: counting it separately (autoincrement)
  // would cost a second row written on every save, here and in the outbox
  history: {
    seq: 'INTEGER PRIMARY KEY',
    at: 'TEXT NOT NULL',
    actor: 'TEXT NOT NULL',
    actor_kind: 'TEXT NOT NULL',
    action: 'TEXT NOT NULL',
    entity: 'TEXT NOT NULL',
    entity_id: 'TEXT NOT NULL',
    label: 'TEXT NOT NULL',
    changes: 'TEXT NOT NULL',
    // set on a row added by a request that named itself, so that the same
    // request sent again (a save retried after a lost answer) adds nothing
    request_id: 'TEXT',
  },
  // what still has to be pushed to the sheet: which row, not what changed,
  // since the push sends the row as it is by then
  outbox: {
    seq: 'INTEGER PRIMARY KEY',
    entity: 'TEXT NOT NULL',
    entity_id: 'TEXT NOT NULL',
    op: 'TEXT NOT NULL',
    at: 'TEXT NOT NULL',
  },
  // each row's fields as the sheet and the database last agreed on them,
  // keyed `<table>:<id>`: what tells a sheet edit from an app edit
  snapshot: {
    key: 'TEXT PRIMARY KEY',
    data: 'TEXT NOT NULL',
  },
  sync_state: {
    key: 'TEXT PRIMARY KEY',
    value: 'TEXT NOT NULL',
  },
}

const SYSTEM_INDEXES = {
  // signing in clears that person's ended sessions, and removing a user ends
  // theirs; without this each would read the whole table
  sessions_by_email: 'sessions (email)',
  // only the entries that carry a request id are in it, so the others don't pay for it
  history_by_request: 'history (request_id) WHERE request_id IS NOT NULL',
}

function columnsOf(table: Table): Record<string, string> {
  const columns: Record<string, string> = { id: 'TEXT PRIMARY KEY' }
  // nullable whatever the schema requires: a row pulled from the sheet with a
  // blank cell still has to fit, and is reported instead of refused
  for (const [key, column] of Object.entries(table.columns)) columns[dbName(key)] = sqlType(column)
  columns.rev = 'INTEGER NOT NULL DEFAULT 1'
  columns.updated_at = 'TEXT NOT NULL'
  return columns
}

export function snapshotOf(schema: Schema): Snapshot {
  const tables: Snapshot['tables'] = {}
  for (const table of [schema.users, ...Object.values(schema.tables)]) tables[table.name] = columnsOf(table)
  return { version: 1, tables: { ...tables, ...SYSTEM }, indexes: SYSTEM_INDEXES }
}

export const EMPTY_SNAPSHOT: Snapshot = { version: 1, tables: {} }

export interface MigrationPlan {
  statements: string[]
  /** What the schema no longer has, left untouched in the database. */
  leftInPlace: string[]
}

export function diffSnapshots(from: Snapshot, to: Snapshot): MigrationPlan {
  const statements: string[] = []
  const leftInPlace: string[] = []
  for (const [name, columns] of Object.entries(to.tables)) {
    const existing = from.tables[name]
    if (!existing) {
      const definitions = Object.entries(columns).map(([column, definition]) => `${column} ${definition}`)
      statements.push(`CREATE TABLE ${name} (${definitions.join(', ')})`)
      continue
    }
    for (const [column, definition] of Object.entries(columns)) {
      if (!(column in existing)) statements.push(`ALTER TABLE ${name} ADD COLUMN ${column} ${definition}`)
    }
    for (const column of Object.keys(existing)) {
      if (!(column in columns)) leftInPlace.push(`${name}.${column}`)
    }
  }
  for (const name of Object.keys(from.tables)) {
    if (!(name in to.tables)) leftInPlace.push(name)
  }
  for (const [name, target] of Object.entries(to.indexes ?? {})) {
    if (!(name in (from.indexes ?? {}))) statements.push(`CREATE INDEX ${name} ON ${target}`)
  }
  return { statements, leftInPlace }
}

/** The tables and columns a database has now. Only names are compared, so the definitions are left blank. */
export async function introspect(database: Database, tableNames: string[]): Promise<Snapshot> {
  const tables: Snapshot['tables'] = {}
  const [indexes, ...results] = await database.batch([
    { sql: "SELECT name FROM sqlite_master WHERE type = 'index'" },
    ...tableNames.map((name) => ({ sql: `PRAGMA table_info(${name})` })),
  ])
  results.forEach((result, index) => {
    if (result.rows.length === 0) return
    tables[tableNames[index]!] = Object.fromEntries(result.rows.map((row) => [String(row.name), '']))
  })
  return { version: 1, tables, indexes: Object.fromEntries(indexes!.rows.map((row) => [String(row.name), ''])) }
}

/** Brings a database up to the schema, creating what's missing. Safe to run again. */
export async function migrate(database: Database, schema: Schema): Promise<MigrationPlan> {
  const target = snapshotOf(schema)
  const current = await introspect(database, Object.keys(target.tables))
  const plan = diffSnapshots(current, target)
  await database.batch(plan.statements.map((sql) => ({ sql })))
  return plan
}

export interface MigrationFile {
  /** `0003_add_books_isbn.sql` */
  name: string
  sql: string
  snapshot: Snapshot
  leftInPlace: string[]
}

/**
 * The next migration file for an app, given the snapshot its last one left
 * and how many files exist already. Null when the schema hasn't changed.
 */
export function nextMigration(previous: Snapshot, schema: Schema, existingFiles: number): MigrationFile | null {
  const snapshot = snapshotOf(schema)
  const plan = diffSnapshots(previous, snapshot)
  if (plan.statements.length === 0) return null
  const created = plan.statements.filter((s) => s.startsWith('CREATE TABLE') || s.startsWith('CREATE INDEX')).map((s) => s.split(' ')[2])
  const added = plan.statements.filter((s) => s.startsWith('ALTER TABLE')).map((s) => `${s.split(' ')[2]}_${s.split(' ')[5]}`)
  const words = existingFiles === 0 ? ['first_tables'] : [...created.map((t) => `create_${t}`), ...added.map((c) => `add_${c}`)]
  const title = words.slice(0, 3).join('_and_') + (words.length > 3 ? '_and_more' : '')
  return {
    name: `${String(existingFiles + 1).padStart(4, '0')}_${title}.sql`,
    sql: plan.statements.map((statement) => `${statement};`).join('\n') + '\n',
    snapshot,
    leftInPlace: plan.leftInPlace,
  }
}
