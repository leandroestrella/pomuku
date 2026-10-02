/**
 * The little the backend asks of a database, so d1 can be swapped for sqlite
 * on node, or another sql database, without touching anything above it.
 */

export type SqlValue = string | number | null

export interface Statement {
  sql: string
  params?: SqlValue[]
}

export interface StatementResult<Row = Record<string, SqlValue>> {
  rows: Row[]
  /** Rows changed by an insert, update or delete. */
  changes: number
  /** What the database counted against its plan; 0 where it doesn't count. */
  rowsRead: number
  rowsWritten: number
  durationMs: number
}

export interface Database {
  query<Row = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): Promise<StatementResult<Row>>
  /** Runs the statements in order, in one transaction: all of them or none. */
  batch(statements: Statement[]): Promise<StatementResult[]>
}

export interface DatabaseUse {
  statements: number
  rowsRead: number
  rowsWritten: number
  durationMs: number
}

/** Wraps a database so that what a request cost can be read afterwards. */
export function counting(database: Database): Database & { use: DatabaseUse } {
  const use: DatabaseUse = { statements: 0, rowsRead: 0, rowsWritten: 0, durationMs: 0 }
  const add = (result: StatementResult<any>) => {
    use.statements++
    use.rowsRead += result.rowsRead
    use.rowsWritten += result.rowsWritten
    use.durationMs += result.durationMs
  }
  return {
    use,
    async query<Row = Record<string, SqlValue>>(sql: string, params?: SqlValue[]) {
      const result = await database.query<Row>(sql, params)
      add(result)
      return result
    },
    async batch(statements) {
      const results = await database.batch(statements)
      results.forEach(add)
      return results
    },
  }
}
