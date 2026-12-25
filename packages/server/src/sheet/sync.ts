/**
 * Keeps the google sheet and the database the same, in both directions, with
 * nothing running on a timetable: a save pushes, and a pull runs when the
 * sheet's menu asks for one or when someone opens the app.
 *
 * push  sends the rows waiting in the outbox. Only the cells the app changed
 *       are written, so an edit made in the sheet to another cell of the same
 *       row survives until the next pull picks it up, and a new row fills
 *       only the table's own columns. Where the sheet changed
 *       the same cell too, the app wins and the sheet's value goes to history.
 *       A push that fails leaves the outbox as it was, for the next one.
 *
 * pull  first asks whether the sheet changed since the last pull, and stops if
 *       not. Otherwise every tab is due a look, one tab per run, at most a
 *       hundred changed rows per run: the free plan gives a request 10 ms of
 *       cpu, so the work is spread over as many runs as it takes.
 */
import type { Database, Statement } from '../db/types.js'
import { diffFields, historyText } from '../history.js'
import { randomId, uniqueId, type Schema, type Table } from '../schema.js'
import { dbName, encode, reader } from '../sql.js'
import { columnLetter, headerIndex, readCell, toCell, type Cell } from './cells.js'
import type { Range, Sheets, Written } from './google.js'
import { planPull, same, type Issue } from './merge.js'

/** The validation tab's name when the schema doesn't give one. */
export const VALIDATION_TAB = 'Validation'
const VALIDATION_HEADER = ['Tab', 'Row', 'ID', 'Column', 'Value', 'Problem']

interface SyncState {
  /** The sheet's last-changed time that everything up to has been pulled. */
  marker: string | null
  /** Tables still due a look in the round under way. */
  pending: string[]
  /** The sheet's last-changed time when that round began. */
  pendingModified: string | null
  /** The sheet's last-changed time as the round last left it, its own writing included. */
  pendingSeen: string | null
  /** Whether anyone else changed the sheet while the round was under way. */
  pendingForeign: boolean
  checkedAt: string | null
  issues: Record<string, Issue[]>
  /** A tab larger than one part, part of the way through: its next row, and the problems found so far. */
  part: { table: string; next: number; issues: Issue[] } | null
}

export interface PushResult {
  pushed: number
  conflicts: number
  /** Whether rows are still waiting in the outbox. */
  more: boolean
}

export interface PullResult {
  /** False when the sheet hadn't changed and nothing was read. */
  changed: boolean
  table?: string
  applied: number
  added: number
  removed: number
  issues: number
  /** Whether tabs or rows are still due a look. */
  more: boolean
}

export interface SyncOptions {
  schema: Schema
  now?: () => Date
  /** The most outbox rows a push sends, and the most changed rows a pull applies, in one run. */
  batch?: number
  /** How old the last look at the sheet has to be before a visit takes another. */
  visitMinutes?: number
  /**
   * The most rows of a tab a pull compares in one run; a larger tab is looked
   * at a part per run. Each row compared costs cpu time, of which a request
   * on the free plan gets 10 ms.
   */
  pullRows?: number
}

const EMPTY: SyncState = { marker: null, pending: [], pendingModified: null, pendingSeen: null, pendingForeign: false, checkedAt: null, issues: {}, part: null }
const marks = (count: number) => Array.from({ length: count }, () => '?').join(', ')
const snapshotKey = (table: Table, id: string) => `${table.name}:${id}`
// a tab kept whole waits its turn in a round next to the tables, under this name
const TAB = 'tab:'

/** A tab kept whole, as the last pull found it; empty until one has run. */
export async function readTab(db: Database, name: string): Promise<Cell[][]> {
  const kept = (await db.query<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [TAB + name])).rows[0]
  return kept ? (JSON.parse(kept.value) as Cell[][]) : []
}

const SAVE_SNAPSHOT = 'INSERT INTO snapshot (key, data) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data'
// the same, but only if the statement before it changed a row
const SAVE_SNAPSHOT_IF = 'INSERT INTO snapshot (key, data) SELECT ?, ? WHERE changes() > 0 ON CONFLICT (key) DO UPDATE SET data = excluded.data'
const LOG = `INSERT INTO history (at, actor, actor_kind, action, entity, entity_id, label, changes) VALUES (?, 'sheet', 'sheet', ?, ?, ?, ?, ?)`
const LOG_IF = `INSERT INTO history (at, actor, actor_kind, action, entity, entity_id, label, changes) SELECT ?, 'sheet', 'sheet', ?, ?, ?, ?, ? WHERE changes() > 0`

export function createSync(options: SyncOptions) {
  const { schema } = options
  const now = options.now ?? (() => new Date())
  const batch = options.batch ?? 100
  const pullRows = options.pullRows ?? 50
  const visitMs = (options.visitMinutes ?? 5) * 60_000
  const tables = new Map<string, Table>([...Object.values(schema.tables), schema.users].map((table) => [table.name, table]))
  /** Everything a round looks at: each table's tab, then the tabs kept whole. */
  const round = () => [...tables.keys(), ...Object.keys(schema.tabs ?? {}).map((name) => TAB + name)]
  // when this worker last looked, so that most visits cost nothing at all
  let lookedAt = 0

  async function loadState(db: Database): Promise<SyncState> {
    const result = await db.query<{ value: string }>("SELECT value FROM sync_state WHERE key = 'state'")
    return result.rows[0] ? { ...EMPTY, ...JSON.parse(result.rows[0].value) } : { ...EMPTY }
  }

  const saveState = (state: SyncState): Statement => ({
    sql: "INSERT INTO sync_state (key, value) VALUES ('state', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    params: [JSON.stringify(state)],
  })

  const fieldsOf = (table: Table, row: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(table.columns).map((key) => [key, row[key] ?? null]))
  const labelOf = (table: Table, row: Record<string, unknown>, id: string) => table.label?.(row) || id

  /** Rows by id, read in groups small enough for one statement's parameters. */
  async function byId<T>(db: Database, sql: (marks: string) => string, ids: string[], entry: (row: any) => [string, T]): Promise<Map<string, T>> {
    const found = new Map<string, T>()
    for (let start = 0; start < ids.length; start += 80) {
      const group = ids.slice(start, start + 80)
      const result = await db.query(sql(marks(group.length)), group)
      for (const row of result.rows) found.set(...entry(row))
    }
    return found
  }

  // --- push -----------------------------------------------------------------

  /**
   * One push at a time. Two saves a moment apart each start a push, and both
   * would find the same row waiting and add it to the sheet. So a push first
   * takes hold of the sheet; one that finds it held leaves, and the one
   * holding it looks again before it goes, taking what was saved meanwhile.
   * A hold left behind by a push that died is given up after a minute.
   */
  async function hold(db: Database): Promise<string | null> {
    const until = new Date(now().getTime() + 60_000).toISOString()
    const taken = await db.query(
      "INSERT INTO sync_state (key, value) VALUES ('pushing', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE sync_state.value < ?",
      [until, now().toISOString()],
    )
    return taken.changes ? until : null
  }

  const waiting = async (db: Database) => (await db.query('SELECT 1 FROM outbox LIMIT 1')).rows.length > 0

  async function push(db: Database, sheets: Sheets): Promise<PushResult> {
    const total: PushResult = { pushed: 0, conflicts: 0, more: false }
    // most pushes find one save waiting; the further turns are for saves made while it was sent
    for (let turn = 0; turn < 5 && (await waiting(db)); turn++) {
      const held = await hold(db)
      if (!held) return { ...total, more: true }
      let sent: PushResult
      try {
        sent = await pushBatch(db, sheets)
      } finally {
        await db.query("DELETE FROM sync_state WHERE key = 'pushing' AND value = ?", [held])
      }
      total.pushed += sent.pushed
      total.conflicts += sent.conflicts
      total.more = sent.more
      // more than a batch was waiting: whoever asked asks again
      if (sent.more) break
    }
    return total
  }

  async function pushBatch(db: Database, sheets: Sheets): Promise<PushResult> {
    const outbox = await db.query<{ seq: number; entity: string; entity_id: string }>(
      'SELECT seq, entity, entity_id FROM outbox ORDER BY seq LIMIT ?',
      [batch + 1],
    )
    const entries = outbox.rows.slice(0, batch)
    if (entries.length === 0) return { pushed: 0, conflicts: 0, more: false }
    const modifiedBefore = await sheets.modifiedTime()

    const idsByTable = new Map<string, Set<string>>()
    for (const entry of entries) {
      if (!tables.has(entry.entity)) continue
      if (!idsByTable.has(entry.entity)) idsByTable.set(entry.entity, new Set())
      idsByTable.get(entry.entity)!.add(entry.entity_id)
    }

    const at = now().toISOString()
    const writes: Written[] = []
    const appends: { tab: string; rows: Cell[][]; days: { row: number; position: number; day: string }[] }[] = []
    const deletes: { tab: string; rows: number[] }[] = []
    const statements: Statement[] = []
    let conflicts = 0

    for (const [name, idSet] of idsByTable) {
      const table = tables.get(name)!
      const ids = [...idSet]
      const read = reader(table)
      const rows = await byId(db, (m) => `SELECT * FROM ${table.name} WHERE id IN (${m})`, ids, (raw) => [String(raw.id), read(raw) as Record<string, unknown>])
      const base = await byId(db, (m) => `SELECT key, data FROM snapshot WHERE key IN (${m})`, ids.map((id) => snapshotKey(table, id)), (raw) => [
        String(raw.key).slice(table.name.length + 1),
        JSON.parse(raw.data) as Record<string, unknown>,
      ])

      let [header] = await sheets.read([{ tab: table.tab, range: '1:1' }])
      if (header === null || header === undefined) {
        const names = [table.idHeader, ...Object.values(table.columns).map((column) => column.header)]
        await sheets.addTab(table.tab, names)
        header = [names]
      }
      const headers = headerIndex(header[0])
      const idColumn = headers.get(table.idHeader)
      if (idColumn === undefined) throw new Error(`the "${table.tab}" tab has no "${table.idHeader}" column`)
      const width = Math.max(header[0]?.length ?? 0, idColumn + 1)
      const columns = Object.entries(table.columns).flatMap(([key, column]) => {
        const position = headers.get(column.header)
        return position === undefined ? [] : [{ key, column, position }]
      })

      const letter = columnLetter(idColumn)
      const [idCells] = await sheets.read([{ tab: table.tab, range: `${letter}:${letter}` }])
      const rowNumbers = new Map<string, number>()
      ;(idCells ?? []).forEach((cells, index) => {
        const typed = String(cells[0] ?? '').trim()
        const id = typed && table.cleanId ? table.cleanId(typed) : typed
        if (index > 0 && id && !rowNumbers.has(id)) rowNumbers.set(id, index + 1)
      })

      // the cells as they are now, for the rows about to be written over
      const present = ids.filter((id) => rows.has(id) && rowNumbers.has(id))
      const current = await sheets.read(present.map((id) => ({ tab: table.tab, range: `A${rowNumbers.get(id)}:${columnLetter(width - 1)}${rowNumbers.get(id)}` })))
      const cellsNow = new Map(present.map((id, index) => [id, current[index]?.[0] ?? []]))

      const appended: Cell[][] = []
      const days: { row: number; position: number; day: string }[] = []
      const deleted: number[] = []
      for (const id of ids) {
        const row = rows.get(id)
        const rowNumber = rowNumbers.get(id)
        const key = snapshotKey(table, id)
        if (!row) {
          if (rowNumber) deleted.push(rowNumber)
          statements.push({ sql: 'DELETE FROM snapshot WHERE key = ?', params: [key] })
          continue
        }
        const was = base.get(id)
        const agreed: Record<string, unknown> = { ...(was ?? {}) }
        if (!rowNumber) {
          // only the table's own columns: whatever else the tab has (a formula
          // filling its column, someone's notes) is left alone
          const cells: Cell[] = Array.from({ length: width }, () => null)
          cells[idColumn] = id
          for (const { key: field, column, position } of columns) {
            const value = row[field] ?? null
            if (value !== null) cells[position] = toCell(column, value)
            if (value !== null && column.kind === 'date') days.push({ row: appended.length, position, day: value as string })
            agreed[field] = value
          }
          appended.push(cells)
        } else {
          const lost: string[] = []
          for (const { key: field, column, position } of columns) {
            if (was && same(was[field], row[field])) continue
            // the sheet changed this cell too: the app's value replaces it, and the sheet's is kept in history
            const theirs = readCell(column, cellsNow.get(id)?.[position])
            const theirValue = 'value' in theirs ? theirs.value : String(cellsNow.get(id)?.[position] ?? '')
            if (was && !same(theirValue, was[field]) && !same(theirValue, row[field])) {
              lost.push(`${field}: the sheet's "${historyText(theirValue)}" was replaced by the app's "${historyText(row[field])}"`)
            }
            const range = `${columnLetter(position)}${rowNumber}`
            if (column.kind === 'date' && (row[field] ?? null) !== null) writes.push({ tab: table.tab, range, values: [[row[field] as string]], typed: true })
            else writes.push({ tab: table.tab, range, values: [[toCell(column, row[field])]] })
            agreed[field] = row[field] ?? null
          }
          if (lost.length) {
            conflicts++
            statements.push({ sql: LOG, params: [at, 'conflict', table.name, id, labelOf(table, row, id), lost.join('; ')] })
          }
        }
        statements.push({ sql: SAVE_SNAPSHOT, params: [key, JSON.stringify(agreed)] })
      }
      appends.push({ tab: table.tab, rows: appended, days })
      deletes.push({ tab: table.tab, rows: deleted })
    }

    await sheets.write(writes)
    // a new row holds its days as the sheet's day count from the start; entering
    // them once more, as typed, is what makes the sheet show them as dates
    const shown: Written[] = []
    for (const { tab, rows, days } of appends) {
      const first = await sheets.append(tab, rows)
      if (first) for (const { row, position, day } of days) shown.push({ tab, range: `${columnLetter(position)}${first + row}`, values: [[day]], typed: true })
    }
    await sheets.write(shown)
    for (const { tab, rows } of deletes) await sheets.deleteRows(tab, rows)

    // the sheet has it all now; if the database can't be told so, the next
    // push finds every row already in place and only repeats the same values
    const last = entries[entries.length - 1]!.seq
    // if nobody else touched the sheet meanwhile, these changes needn't be pulled back
    const state = await loadState(db)
    if (state.pending.length === 0 && state.marker === modifiedBefore) {
      state.marker = await sheets.modifiedTime()
      statements.push(saveState(state))
    } else if (state.pending.length && state.pendingSeen === modifiedBefore) {
      state.pendingSeen = await sheets.modifiedTime()
      statements.push(saveState(state))
    }
    await db.batch([{ sql: 'DELETE FROM outbox WHERE seq <= ?', params: [last] }, ...statements])
    return { pushed: entries.length, conflicts, more: outbox.rows.length > batch }
  }

  // --- pull -----------------------------------------------------------------

  async function pull(db: Database, sheets: Sheets, request: { always?: boolean; removeMissing?: boolean } = {}): Promise<PullResult> {
    const result: PullResult = { changed: false, applied: 0, added: 0, removed: 0, issues: 0, more: false }
    const state = await loadState(db)
    // the problems themselves, whichever tabs they're filed under: a tab looked at for the first time and found clean changes nothing
    const listed = () => JSON.stringify(Object.values(state.issues).flat())
    const issuesBefore = listed()
    const at = now().toISOString()
    const modified = await sheets.modifiedTime()
    state.checkedAt = at

    if (state.pending.length === 0) {
      if (!request.always && modified === state.marker) {
        await db.batch([saveState(state)])
        return result
      }
      state.pending = round()
      state.pendingModified = state.pendingSeen = modified
      state.pendingForeign = false
    } else if (modified !== state.pendingSeen) {
      state.pendingForeign = true
    }
    result.changed = true
    const due = state.pending[0]!
    const table = tables.get(due)
    let wrote = false
    const statements: Statement[] = []
    // the id cells written for new rows, each with the insert that claims its id in the database
    const unclaimed: { statement: number; cell: Range & { values: Cell[][] } }[] = []

    if (due.startsWith(TAB)) {
      // a tab kept whole: no rows to compare, the sheet's cells simply replace what was kept
      const name = due.slice(TAB.length)
      const tab = schema.tabs?.[name]
      result.table = due
      if (tab) {
        const [values] = await sheets.read([{ tab }])
        state.issues[due] = values ? [] : [{ tab, row: 0, id: '', field: '', value: '', problem: 'this tab is missing; what the app last read of it was kept' }]
        const kept = (await db.query<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [due])).rows[0]?.value
        const found = JSON.stringify(values ?? [])
        if (values && found !== kept) {
          statements.push({ sql: 'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', params: [due, found] })
          result.applied = 1
        }
      }
      state.pending.shift()
    } else if (!table) {
      state.pending.shift()
    } else {
      result.table = table.name
      // the header and one part of the tab; a tab no larger than a part is read whole at once
      const first = state.part?.table === table.name ? state.part.next : 2
      const [header, part] = await sheets.read([
        { tab: table.tab, range: '1:1' },
        { tab: table.tab, range: `${first}:${first + pullRows - 1}` },
      ])
      const values = header === null || header === undefined ? null : [header[0] ?? [], ...(part ?? [])]
      const whole = first === 2 && (part?.length ?? 0) < pullRows
      const idColumn = values ? (headerIndex(values[0]).get(table.idHeader) ?? -1) : -1
      const cleaned = (cell: Cell) => {
        const typed = String(cell ?? '').trim()
        return typed && table.cleanId ? table.cleanId(typed) : typed
      }
      // a tab in parts: its id column, read whole each time, says which rows are still on it
      let onTab: Map<string, number> | undefined
      let last = whole || idColumn === -1
      if (values && !last) {
        const [column] = await sheets.read([{ tab: table.tab, range: `${columnLetter(idColumn)}2:${columnLetter(idColumn)}` }])
        onTab = new Map()
        ;(column ?? []).forEach((cells, index) => {
          const id = cleaned(cells[0])
          if (id && !onTab!.has(id)) onTab!.set(id, index + 2)
        })
        last = first + pullRows - 1 >= (column?.length ?? 0) + 1
      }
      const partIds = idColumn === -1 ? [] : (values ?? []).slice(1).map((cells) => cleaned(cells[idColumn])).filter(Boolean)
      const read = reader(table)
      const rowEntry = (raw: any): [string, Record<string, unknown>] => [String(raw.id), read(raw) as Record<string, unknown>]
      const snapshotEntry = (raw: any): [string, Record<string, unknown>] => [String(raw.key).slice(table.name.length + 1), JSON.parse(raw.data)]
      const range = [`${table.name}:`, `${table.name};`]
      let rows: Map<string, Record<string, unknown>>
      let base: Map<string, Record<string, unknown>>
      // how many rows of the table have been synced: the measure of a tab that lost most of them
      let synced = 0
      if (!values || whole || idColumn === -1) {
        // every snapshot key of this table sits between `<table>:` and `<table>;`
        base = new Map((await db.query('SELECT key, data FROM snapshot WHERE key >= ? AND key < ?', range)).rows.map(snapshotEntry))
        rows = values ? new Map((await db.query(`SELECT * FROM ${table.name}`)).rows.map(rowEntry)) : new Map()
        synced = base.size
      } else {
        // a part: its own rows, and once it's the last, the synced rows no longer on the tab
        let wanted = partIds
        if (last) {
          // the database picks out the ids no longer on the tab, so only those come back:
          // every key of a large table, sent to the worker and compared there, cost more cpu than a whole part
          const onTabIds = JSON.stringify([...onTab!.keys()])
          const idFrom = table.name.length + 2 // where the id starts in `<table>:<id>`, counting from 1
          const [kept, away] = await db.batch([
            { sql: 'SELECT count(*) AS n FROM snapshot WHERE key >= ? AND key < ?', params: range },
            {
              sql:
                `SELECT substr(key, ?) AS id FROM snapshot WHERE key >= ? AND key < ? AND substr(key, ?) NOT IN (SELECT value FROM json_each(?)) ` +
                `UNION SELECT id FROM ${table.name} WHERE id NOT IN (SELECT value FROM json_each(?))`,
              params: [idFrom, ...range, idFrom, onTabIds, onTabIds],
            },
          ])
          synced = Number(kept!.rows[0]?.n ?? 0)
          wanted = [...new Set([...partIds, ...away!.rows.map((raw) => String(raw.id))])]
        }
        base = await byId(db, (m) => `SELECT key, data FROM snapshot WHERE key IN (${m})`, wanted.map((id) => snapshotKey(table, id)), snapshotEntry)
        rows = await byId(db, (m) => `SELECT * FROM ${table.name} WHERE id IN (${m})`, wanted, rowEntry)
      }
      if (values === null) {
        // a tab nothing was ever synced with isn't missing: the first save to its table creates it
        state.issues[table.name] = base.size ? [{ tab: table.tab, row: 0, id: '', field: '', value: '', problem: 'this tab is missing; nothing was synced' }] : []
        state.part = null
        state.pending.shift()
      } else {
        const fields = Object.keys(table.columns)
        const plan = planPull({ table, values, firstRow: first, onTab, rows, base, limit: batch })

        // a tab that lost most of its rows is more likely a slip than an intention
        if (!request.removeMissing && plan.gone.length > 10 && plan.gone.length > synced / 2) {
          plan.issues.push({
            tab: table.tab, row: 0, id: '', field: '', value: String(plan.gone.length),
            problem: 'this many rows are missing from the tab; they were kept. to remove them, run the sync asking for missing rows to be removed',
          })
          plan.gone = []
        }

        // new rows get their id in the sheet first: if the database then fails,
        // the next pull finds the row with its id and adds it under that id
        const sheetIds = new Set<string>(onTab ? onTab.keys() : partIds)
        const minted: (Range & { values: Cell[][] })[] = []
        for (const insert of plan.inserts) {
          if (insert.id) continue
          // a part holds only some of the table's rows; the database is asked about the others
          const taken = async (id: string) =>
            sheetIds.has(id) || rows.has(id) || (!!onTab && (await db.query(`SELECT 1 FROM ${table.name} WHERE id = ?`, [id])).rows.length > 0)
          insert.id = await uniqueId(table.id ? await table.id({ row: insert.values, taken }) : randomId(), taken)
          sheetIds.add(insert.id)
          minted.push({ tab: table.tab, range: `${columnLetter(plan.idColumn)}${insert.rowNumber}`, values: [[insert.id]] })
        }
        if (minted.length) {
          await sheets.write(minted)
          wrote = true
        }

        for (const insert of plan.inserts) {
          const id = insert.id!
          const columns = ['id', ...fields.map(dbName), 'rev', 'updated_at']
          const cell = minted.find((write) => write.values[0]![0] === id)
          if (cell) unclaimed.push({ statement: statements.length, cell: { tab: cell.tab, range: cell.range, values: [['']] } })
          statements.push(
            {
              sql: `INSERT OR IGNORE INTO ${table.name} (${columns.join(', ')}) VALUES (${marks(columns.length)})`,
              params: [id, ...fields.map((key) => encode(table.columns[key]!, insert.values[key])), 1, at],
            },
            { sql: LOG_IF, params: [at, 'create', table.name, id, labelOf(table, insert.values, id), diffFields(null, insert.values, fields)] },
            { sql: SAVE_SNAPSHOT_IF, params: [snapshotKey(table, id), JSON.stringify(fieldsOf(table, insert.values))] },
          )
        }

        for (const update of plan.updates) {
          const before = rows.get(update.id)!
          const agreed = JSON.stringify({ ...base.get(update.id), ...update.apply, ...update.agree })
          const changed = Object.keys(update.apply)
          if (changed.length === 0) {
            statements.push({ sql: SAVE_SNAPSHOT, params: [snapshotKey(table, update.id), agreed] })
            continue
          }
          const merged = { ...before, ...update.apply }
          statements.push(
            {
              // only if the app hasn't saved the row since it was read a moment ago; otherwise the next pull tries again
              sql: `UPDATE ${table.name} SET ${changed.map((key) => `${dbName(key)} = ?`).join(', ')}, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`,
              params: [...changed.map((key) => encode(table.columns[key]!, update.apply[key])), at, update.id, before.rev as number],
            },
            { sql: LOG_IF, params: [at, 'update', table.name, update.id, labelOf(table, merged, update.id), diffFields(before, merged, fields)] },
            { sql: SAVE_SNAPSHOT_IF, params: [snapshotKey(table, update.id), agreed] },
          )
        }

        // a row deleted in the sheet is archived where the table can say so, and removed where it can't
        const archives = table.columns.archived?.kind === 'boolean'
        for (const id of plan.gone) {
          const before = rows.get(id)!
          const guard = [id, before.rev as number]
          if (archives) {
            // the snapshot stays, now saying archived: it's what keeps the row
            // from being sent back to the sheet until the app changes it again
            const archived = { ...before, archived: true }
            statements.push(
              { sql: `UPDATE ${table.name} SET archived = 1, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`, params: [at, ...guard] },
              { sql: LOG_IF, params: [at, 'update', table.name, id, labelOf(table, before, id), 'removed from the sheet; ' + diffFields(before, archived, fields)] },
              { sql: SAVE_SNAPSHOT_IF, params: [snapshotKey(table, id), JSON.stringify(fieldsOf(table, archived))] },
            )
          } else {
            statements.push(
              { sql: `DELETE FROM ${table.name} WHERE id = ? AND rev = ?`, params: guard },
              { sql: LOG_IF, params: [at, 'delete', table.name, id, labelOf(table, before, id), 'removed from the sheet; ' + diffFields(before, null, fields)] },
              { sql: 'DELETE FROM snapshot WHERE key = ?', params: [snapshotKey(table, id)] },
            )
            // someone taken off the allowlist is signed out for good, as when an admin removes them in the app
            if (table === schema.users) statements.push({ sql: 'DELETE FROM sessions WHERE email = ? AND email NOT IN (SELECT id FROM users)', params: [id] })
          }
        }

        for (const id of plan.unsynced) {
          statements.push({ sql: "INSERT INTO outbox (entity, entity_id, op, at) VALUES (?, ?, 'upsert', ?)", params: [table.name, id, at] })
        }

        result.applied = plan.updates.filter((update) => Object.keys(update.apply).length).length
        result.added = plan.inserts.length
        result.removed = plan.gone.length
        result.issues = plan.issues.length
        // a part with more changes than a run applies is looked at again; otherwise the tab moves on to its next part, or is done
        if (!plan.more) {
          // a problem with the tab itself is found by every part; it's kept from the first
          const found = [...(first === 2 ? [] : (state.part?.issues ?? [])), ...plan.issues.filter((issue) => first === 2 || issue.row > 0)]
          // the state is saved with every sync, so a tab full of problems is cut short
          if (last) {
            state.issues[table.name] = found.slice(0, 200)
            state.part = null
            state.pending.shift()
          } else {
            state.part = { table: table.name, next: first + pullRows, issues: found.slice(0, 200) }
          }
        }
      }
    }

    const issuesChanged = listed() !== issuesBefore
    if (issuesChanged) {
      await writeIssues(sheets, state.issues)
      wrote = true
    }
    state.pendingSeen = wrote ? await sheets.modifiedTime() : modified
    if (state.pending.length === 0) {
      // what the round itself wrote to the sheet needn't be pulled back, unless someone else was editing too
      if (state.pendingForeign) {
        // someone was editing while the round went on: what they changed on tabs already looked at is still to be pulled
        state.pending = round()
        state.pendingModified = state.pendingSeen
        state.pendingForeign = false
      } else {
        state.marker = state.pendingSeen
        state.pendingModified = state.pendingSeen = null
      }
    }
    result.more = state.pending.length > 0
    const results = await db.batch([...statements, saveState(state)])
    // a save in the app took a minted id between the read and now: the sheet's
    // row loses the id it was given, and the next pull mints it another
    const lost = unclaimed.filter(({ statement }) => results[statement]?.changes === 0)
    if (lost.length) {
      await sheets.write(lost.map(({ cell }) => cell))
      result.added -= lost.length
    }
    return result
  }

  /** Rewrites the sheet's validation tab: every value the last pulls couldn't take, and why. */
  async function writeIssues(sheets: Sheets, issues: Record<string, Issue[]>) {
    const rows = Object.values(issues).flat().map((issue) => [issue.tab, issue.row || '', issue.id, issue.field, issue.value, issue.problem])
    const tab = schema.validationTab ?? VALIDATION_TAB
    const [existing] = await sheets.read([{ tab, range: '1:1' }])
    if (existing === null || existing === undefined) {
      if (rows.length === 0) return
      await sheets.addTab(tab, VALIDATION_HEADER)
    } else {
      await sheets.clear({ tab, range: 'A2:F' })
    }
    await sheets.write(rows.length ? [{ tab, range: `A2:F${rows.length + 1}`, values: rows }] : [])
  }

  // --- what starts a sync ---------------------------------------------------

  /** The sheet's "sync now": sends what's waiting, then looks at the next tab whether or not the sheet seems changed. */
  async function syncNow(db: Database, sheets: Sheets, request: { removeMissing?: boolean } = {}) {
    const pushed = await push(db, sheets)
    const pulled = await pull(db, sheets, { always: true, removeMissing: request.removeMissing })
    lookedAt = now().getTime()
    return { pushed, pulled, done: !pushed.more && !pulled.more, validationTab: schema.validationTab ?? VALIDATION_TAB }
  }

  /** Someone opened the app: looks at the sheet if the last look is old enough. */
  async function visit(db: Database, sheets: Sheets) {
    const time = now().getTime()
    if (time - lookedAt < visitMs) return { ran: false as const }
    lookedAt = time
    const state = await loadState(db)
    if (state.pending.length === 0 && state.checkedAt && time - new Date(state.checkedAt).getTime() < visitMs) return { ran: false as const }
    const pushed = await push(db, sheets)
    const pulled = await pull(db, sheets)
    // a round under way goes on at the next visit, without waiting
    if (pulled.more) lookedAt = 0
    return { ran: true as const, pushed, pulled }
  }

  return { push, pull, syncNow, visit }
}

export type Sync = ReturnType<typeof createSync>
