import type { Database, SqlValue, StatementResult } from './types.js'

function result(d1: D1Result): StatementResult<any> {
  return {
    rows: d1.results ?? [],
    changes: d1.meta.changes ?? 0,
    rowsRead: d1.meta.rows_read ?? 0,
    rowsWritten: d1.meta.rows_written ?? 0,
    durationMs: d1.meta.duration ?? 0,
  }
}

/** Cloudflare d1 as pomuku's database. */
export function d1(binding: D1Database): Database {
  const prepare = (sql: string, params: SqlValue[] = []) => binding.prepare(sql).bind(...params)
  return {
    async query(sql, params) {
      return result(await prepare(sql, params).all())
    },
    async batch(statements) {
      if (statements.length === 0) return []
      const results = await binding.batch(statements.map((s) => prepare(s.sql, s.params)))
      return results.map(result)
    },
  }
}
