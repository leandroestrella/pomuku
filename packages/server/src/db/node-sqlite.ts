import { DatabaseSync } from 'node:sqlite'
import type { Database, SqlValue, Statement, StatementResult } from './types.js'

/**
 * Node's built-in sqlite as pomuku's database, for a host that runs node
 * instead of cloudflare workers. Kept out of the main entry so a worker's
 * bundle never tries to load `node:sqlite`.
 */
export function nodeSqlite(path = ':memory:'): Database & { close: () => void } {
  const db = new DatabaseSync(path)

  const run = ({ sql, params = [] }: Statement): StatementResult<any> => {
    const started = performance.now()
    const statement = db.prepare(sql)
    // a statement that returns rows is read with all(); anything else with run()
    const reads = statement.columns().length > 0
    const rows = reads ? statement.all(...params) : []
    const changes = reads ? 0 : Number(statement.run(...params).changes)
    return { rows, changes, rowsRead: 0, rowsWritten: 0, durationMs: performance.now() - started }
  }

  return {
    async query(sql: string, params?: SqlValue[]) {
      return run({ sql, params })
    },
    async batch(statements) {
      db.exec('BEGIN')
      try {
        const results = statements.map(run)
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => db.close(),
  }
}
