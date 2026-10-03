/**
 * The history log: every write leaves one entry saying who, what, which row,
 * and a before → after diff in plain text. The point is recovery by hand:
 * anyone reading the log can see what a bad write replaced and retype it.
 *
 *   create  every non-empty field of the new row
 *   update  only the fields that changed, `field: before → after`
 *   delete  every non-empty field of the row that was removed
 */

/** `conflict`: a sheet edit that lost to a change made in the app; the entry keeps the sheet's value. */
export type HistoryAction = 'create' | 'update' | 'delete' | 'conflict'

export interface HistoryEntry {
  at: string
  actor: string
  actorKind: 'person' | 'token' | 'sheet'
  action: HistoryAction
  entity: string
  entityId: string
  label: string
  changes: string
}

/** A field's value as history text: lists comma-joined, null as ''. */
export function historyText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map(historyText).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** The before → after text for the fields that differ, in `fields` order. */
export function diffFields(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  fields: string[],
): string {
  const parts: string[] = []
  for (const field of fields) {
    const was = before ? historyText(before[field]) : ''
    const is = after ? historyText(after[field]) : ''
    if (was === is) continue
    if (!before) parts.push(`${field}: ${is}`)
    else if (!after) parts.push(`${field}: ${was}`)
    else parts.push(`${field}: ${was} → ${is}`)
  }
  return parts.join('; ')
}

/** The action a change amounts to, from which sides exist. */
export function actionOf(before: unknown, after: unknown): HistoryAction {
  return !before ? 'create' : !after ? 'delete' : 'update'
}
