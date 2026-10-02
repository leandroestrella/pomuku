/**
 * What the worker and the measure script both need: the shape of the test
 * data, and the comparison a pull runs, so the script can rebuild the sheet
 * the worker was seeded with and time the same comparison in node.
 */

export const COLUMNS = 20
export const DATA_COLUMNS = Array.from({ length: COLUMNS }, (_, k) => `c${k}`)

export function rowId(i) {
  return `ROW-${String(i).padStart(5, '0')}`
}

/** A row's id and its values: the same everywhere, so the measure script can rebuild the sheet. */
export function seedRow(i) {
  return [rowId(i), ...DATA_COLUMNS.map((_, k) => `value ${i}.${k} of the sheet`)]
}

/**
 * What a pull has to do, given the sheet, the database and the snapshot of
 * the last sync: sheet edits to apply, cells both sides changed (the app's
 * value wins), rows deleted in the sheet, and new sheet rows without an id.
 */
export function threeWay(values, dbRows, snapshotRows) {
  const [header, ...sheetRows] = values
  const idCol = header.indexOf('id')
  const cols = header.map((name, index) => ({ name, index })).filter(({ name }) => name !== 'id')
  const db = new Map(dbRows.map((r) => [r.id, r]))
  const base = new Map(snapshotRows.map((r) => [r.id, r]))
  const seen = new Set()
  let applyFromSheet = 0
  let conflicts = 0
  let added = 0
  for (const sheetRow of sheetRows) {
    const id = sheetRow[idCol]
    if (!id) {
      added++
      continue
    }
    seen.add(id)
    const mine = db.get(id)
    const was = base.get(id)
    if (!mine || !was) continue
    for (const { name, index } of cols) {
      const theirs = sheetRow[index] ?? ''
      if (theirs === was[name]) continue
      if (mine[name] === was[name]) applyFromSheet++
      else if (mine[name] !== theirs) conflicts++
    }
  }
  let deleted = 0
  for (const id of base.keys()) if (!seen.has(id)) deleted++
  return { applyFromSheet, conflicts, deleted, added }
}
