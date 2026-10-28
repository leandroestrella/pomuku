import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { d1 } from './db/d1.js'
import { nodeSqlite } from './db/node-sqlite.js'
import type { Database } from './db/types.js'
import { migrate } from './migrate.js'
import { ApiError, store, type StoreContext } from './rows.js'
import { defineSchema, table, text } from './schema.js'
import { testD1 } from './testing.js'

const schema = defineSchema({
  tables: {
    books: table({
      tab: 'Catalog',
      columns: { title: text('Title', { required: true }) },
      id: ({ row }) => row.title.slice(0, 3).toUpperCase(),
    }),
  },
})
const books = schema.tables.books

/**
 * Two saves at the same moment, made certain: the first `blind` id checks
 * find nothing, as when another save's row isn't in yet.
 */
function racing(database: Database, blind: number): Database {
  return {
    ...database,
    async query(sql, params) {
      if (blind > 0 && sql.startsWith('SELECT 1 FROM books WHERE id')) {
        blind--
        return { rows: [], changes: 0, rowsRead: 0, rowsWritten: 0, durationMs: 0 }
      }
      return database.query(sql, params)
    },
  }
}

describe.each(['d1', 'node:sqlite'] as const)('adding rows on %s', (kind) => {
  let database: Database
  let dispose = async () => {}
  const context = (db: Database): StoreContext => ({ db, writer: { name: 'Bob', kind: 'person' }, now: () => new Date('2026-10-28T10:00:00Z'), changes: [] })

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
    await migrate(database, schema)
  })
  afterAll(() => dispose())

  it('gives the second of two rows minting the same id at once the next free one', async () => {
    const both = await Promise.all([
      store(context(database), books).create({ title: 'Emery' }),
      store(context(database), books).create({ title: 'Emerald' }),
    ])
    expect(both.map((row) => row.id).sort()).toEqual(['EME', 'EME-2'])

    // the same when the loser had already found the id free
    const late = await store(context(racing(database, 1)), books).create({ title: 'Emeline' })
    expect(late.id).toBe('EME-3')
    const { rows } = await database.query("SELECT id FROM books WHERE id LIKE 'EME%' ORDER BY id")
    expect(rows.map((row) => row.id)).toEqual(['EME', 'EME-2', 'EME-3'])
    const logged = await database.query("SELECT entity_id FROM history WHERE entity_id LIKE 'EME%'")
    expect(logged.rows).toHaveLength(3)
  })

  it('refuses an id given by the caller that is taken, also when it loses the race', async () => {
    const lost = store(context(racing(database, 1)), books).create({ title: 'Again' }, { id: 'EME' })
    await expect(lost).rejects.toBeInstanceOf(ApiError)
    await expect(lost).rejects.toMatchObject({ status: 409 })
  })
})
