import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { d1 } from './db/d1.js'
import { nodeSqlite } from './db/node-sqlite.js'
import type { Database } from './db/types.js'
import { diffSnapshots, EMPTY_SNAPSHOT, migrate, nextMigration, snapshotOf } from './migrate.js'
import { boolean, defineSchema, integer, table, text } from './schema.js'
import { testD1 } from './testing.js'

const first = defineSchema({ tables: { books: table({ tab: 'Catalog', columns: { title: text('Title'), bestBefore: text('Best before') } }) } })
const second = defineSchema({
  tables: {
    books: table({ tab: 'Catalog', columns: { title: text('Title'), year: integer('Year'), borrowed: boolean('Borrowed') } }),
    notes: table({ tab: 'Notes', columns: { text: text('Note') } }),
  },
})

describe('snapshots', () => {
  it('lists the app\'s tables with snake-case columns, users, and pomuku\'s own tables', () => {
    const snapshot = snapshotOf(first)
    expect(Object.keys(snapshot.tables)).toEqual(['users', 'books', 'sessions', 'tokens', 'history', 'outbox', 'snapshot', 'sync_state'])
    expect(snapshot.tables.books).toEqual({
      id: 'TEXT PRIMARY KEY',
      title: 'TEXT',
      best_before: 'TEXT',
      rev: 'INTEGER NOT NULL DEFAULT 1',
      updated_at: 'TEXT NOT NULL',
    })
  })

  it('creates everything from nothing, then only adds what is new', () => {
    const fresh = diffSnapshots(EMPTY_SNAPSHOT, snapshotOf(first))
    expect(fresh.statements).toHaveLength(10)
    expect(fresh.statements[8]).toBe('CREATE INDEX sessions_by_email ON sessions (email)')
    expect(fresh.statements[1]).toBe(
      'CREATE TABLE books (id TEXT PRIMARY KEY, title TEXT, best_before TEXT, rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL)',
    )
    const next = diffSnapshots(snapshotOf(first), snapshotOf(second))
    expect(next.statements).toEqual([
      'ALTER TABLE books ADD COLUMN year INTEGER',
      'ALTER TABLE books ADD COLUMN borrowed INTEGER',
      'CREATE TABLE notes (id TEXT PRIMARY KEY, text TEXT, rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL)',
    ])
  })

  it('never drops: what the schema no longer has is reported and left', () => {
    const next = diffSnapshots(snapshotOf(second), snapshotOf(first))
    expect(next.statements).toEqual(['ALTER TABLE books ADD COLUMN best_before TEXT'])
    expect(next.leftInPlace).toEqual(['books.year', 'books.borrowed', 'notes'])
  })
})

describe('nextMigration', () => {
  it('numbers and names the files, and is null when nothing changed', () => {
    const one = nextMigration(EMPTY_SNAPSHOT, first, 0)!
    expect(one.name).toBe('0001_first_tables.sql')
    expect(one.sql.trim().split('\n')).toHaveLength(10)
    expect(one.sql.endsWith(';\n')).toBe(true)

    const two = nextMigration(one.snapshot, second, 1)!
    expect(two.name).toBe('0002_create_notes_and_add_books_year_and_add_books_borrowed.sql')
    expect(nextMigration(two.snapshot, second, 2)).toBeNull()
  })
})

describe.each(['d1', 'node:sqlite'] as const)('migrate on %s', (kind) => {
  let database: Database
  let dispose = async () => {}

  beforeAll(async () => {
    if (kind === 'd1') {
      const test = await testD1()
      database = d1(test.binding)
      dispose = test.dispose
    } else {
      const sqlite = nodeSqlite()
      database = sqlite
      dispose = async () => sqlite.close()
    }
  })
  afterAll(() => dispose())

  it('creates the tables, does nothing the second time, then adds what a newer schema needs, keeping the rows', async () => {
    expect((await migrate(database, first)).statements).toHaveLength(10)
    expect((await migrate(database, first)).statements).toEqual([])

    await database.query("INSERT INTO books (id, title, updated_at) VALUES ('B1', 'Emma', '2026-01-01')")
    const plan = await migrate(database, second)
    expect(plan.statements).toHaveLength(3)
    expect(plan.leftInPlace).toEqual(['books.best_before'])

    const { rows } = await database.query('SELECT id, title, year, rev FROM books')
    expect(rows).toEqual([{ id: 'B1', title: 'Emma', year: null, rev: 1 }])
  })

  it('runs a batch as one transaction: a failing statement undoes the ones before it', async () => {
    await expect(
      database.batch([
        { sql: "INSERT INTO notes (id, text, updated_at) VALUES ('N1', 'kept?', '2026-01-01')" },
        { sql: "INSERT INTO books (id, title, updated_at) VALUES ('B1', 'again', '2026-01-01')" },
      ]),
    ).rejects.toThrow()
    expect((await database.query('SELECT id FROM notes')).rows).toEqual([])
  })

  it('reports how many rows a statement changed, which later statements of the batch can read', async () => {
    const [missed, skipped, hit, followed] = await database.batch([
      { sql: "UPDATE books SET title = 'x' WHERE id = 'nobody'" },
      { sql: "INSERT INTO notes (id, text, updated_at) SELECT 'N2', 'after a miss', '2026-01-01' WHERE changes() > 0" },
      { sql: "UPDATE books SET title = 'Emma!' WHERE id = 'B1'" },
      { sql: "INSERT INTO notes (id, text, updated_at) SELECT 'N3', 'after a hit', '2026-01-01' WHERE changes() > 0" },
    ])
    expect([missed!.changes, skipped!.changes, hit!.changes, followed!.changes]).toEqual([0, 0, 1, 1])
    expect((await database.query('SELECT id FROM notes')).rows).toEqual([{ id: 'N3' }])
  })
})
