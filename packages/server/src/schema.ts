/**
 * An app's schema: its tables, the sheet tab and header each one maps to, the
 * type of every column and the rules a value has to pass. Everything else is
 * derived from it: the database's tables, the rest routes, the history log's
 * fields, and the row types the web app imports.
 *
 * Nothing here touches a database or a server, so the browser imports the same
 * file to validate a form with the rules the backend will apply.
 */

export type ColumnKind = 'text' | 'integer' | 'number' | 'boolean' | 'date' | 'list' | 'json'

export interface ColumnOptions<T> {
  /** A save without a value is refused. */
  required?: boolean
  /** The only values accepted (for a list, the only items). */
  oneOf?: readonly string[]
  /** An extra rule: returns what's wrong with the value, or null. */
  check?: (value: T) => string | null
}

export interface Column<T = unknown, Required extends boolean = boolean> {
  kind: ColumnKind
  /** The column's header in the sheet: the contract between the sheet and the app. */
  header: string
  required: Required
  oneOf?: readonly string[]
  check?: (value: T) => string | null
  /** Only carries the value's type; never set. */
  readonly __type?: T
}

type Req<O> = O extends { required: true } ? true : false

function column<T>(kind: ColumnKind) {
  return <const O extends ColumnOptions<T>>(header: string, options?: O): Column<T, Req<O>> => ({
    kind,
    header,
    required: (options?.required ?? false) as Req<O>,
    oneOf: options?.oneOf,
    check: options?.check,
  })
}

export const text = column<string>('text')
export const integer = column<number>('integer')
export const number = column<number>('number')
export const boolean = column<boolean>('boolean')
/** A calendar day, `YYYY-MM-DD`. */
export const date = column<string>('date')
/** Several short values in one cell, comma-separated in the sheet. */
export const list = column<string[]>('list')
export const json = column<unknown>('json')

export type Access = 'public' | 'member' | 'admin'

export interface IdContext<Row> {
  row: Row
  /** Whether a row of this table already has the id. */
  taken: (id: string) => Promise<boolean>
}

export interface TableOptions<C extends Record<string, Column<any>>> {
  /** The sheet tab holding this table. */
  tab: string
  /** The header of the id column in the sheet. */
  idHeader?: string
  columns: C
  /**
   * Mints a new row's id, once; it never changes afterwards. Left out, rows get
   * a short random id. A returned id that is already taken gets `-2`, `-3`, …
   */
  id?: (context: IdContext<InputOf<C>>) => string | Promise<string>
  /** What the history log calls a row; its id when left out. */
  label?: (row: InputOf<C>) => string
  /** Who may read: anyone, people on the allowlist, or admins. */
  read?: Access
  /** Who may write: people on the allowlist, or only admins. */
  write?: Exclude<Access, 'public'>
}

export interface Table<C extends Record<string, Column<any>> = Record<string, Column<any>>> {
  name: string
  tab: string
  idHeader: string
  columns: C
  id?: (context: IdContext<any>) => string | Promise<string>
  label?: (row: any) => string
  read: Access
  write: Exclude<Access, 'public'>
  /** The id is typed by a person (a user's email), so a sheet row without one can't be given one. */
  idGiven?: boolean
  /** Brings an id typed by hand to its one form. */
  cleanId?: (id: string) => string
}

type ValueOf<Col> = Col extends Column<infer T, infer R> ? (R extends true ? T : T | null) : never

/** A row's own fields, as an app writes them. */
export type InputOf<C extends Record<string, Column<any>>> = { [K in keyof C]: ValueOf<C[K]> }

/** A row as the api returns it. */
export type RowOf<T extends { columns: Record<string, Column<any>> }> = {
  id: string
  /** Counts the row's saves; sent back with an update so a stale copy is refused. */
  rev: number
  updatedAt: string
} & InputOf<T['columns']>

export interface Schema<T extends Record<string, Table> = Record<string, Table>> {
  tables: T
  users: Table
  /** Tabs kept whole, as the sheet has them: name → the tab's name in the sheet. */
  tabs: Record<string, string>
  /** The tab the sync lists what it couldn't take on, clearing it each time. */
  validationTab: string
}

const NAME = /^[a-z][a-zA-Z0-9]*$/
const RESERVED = new Set(['id', 'rev', 'updatedAt'])

function checkNames(tableName: string, columns: Record<string, Column<any>>) {
  if (!NAME.test(tableName)) throw new Error(`table name "${tableName}" must be letters and digits, starting with a lowercase letter`)
  for (const key of Object.keys(columns)) {
    if (!NAME.test(key)) throw new Error(`column name "${tableName}.${key}" must be letters and digits, starting with a lowercase letter`)
    if (RESERVED.has(key)) throw new Error(`column name "${tableName}.${key}" is kept for the row's own id, rev and updatedAt`)
  }
}

export function table<const C extends Record<string, Column<any>>>(options: TableOptions<C>): Omit<Table<C>, 'name'> {
  return {
    tab: options.tab,
    idHeader: options.idHeader ?? 'ID',
    columns: options.columns,
    id: options.id,
    label: options.label,
    read: options.read ?? 'member',
    write: options.write ?? 'member',
  }
}

/** The columns every app's users table has; an app can add its own. */
export const USER_COLUMNS = {
  name: text('Name'),
  language: text('Language'),
  role: text('Role', { oneOf: ['member', 'admin'] }),
} as const

export const SYSTEM_TABLES = ['users', 'sessions', 'tokens', 'history', 'outbox', 'snapshot', 'sync_state', 'sync'] as const

export interface SchemaOptions<T extends Record<string, Omit<Table, 'name'>>> {
  tables: T
  /** Extra columns on the users table, next to name, language and role. */
  userColumns?: Record<string, Column<any>>
  /** The users tab's own headers for name, language or role, where the sheet calls them something else. */
  userHeaders?: Partial<Record<keyof typeof USER_COLUMNS, string>>
  /**
   * Tabs that aren't tables: no id column, laid out however suits a person
   * (option lists, a grouped outline). Each is kept whole, cell by cell, and
   * only ever read from the sheet; the app's own endpoints make sense of it.
   */
  tabs?: Record<string, string>
  /**
   * The tab the sync lists what it couldn't take on; `Validation` unless the
   * sheet already has a tab of that name for something else. The sync clears
   * it each time, so it must be a tab nothing else is kept on.
   */
  validationTab?: string
}

export function defineSchema<const T extends Record<string, Omit<Table, 'name'>>>(
  options: SchemaOptions<T>,
): Schema<{ [K in keyof T]: T[K] & { name: K & string } }> {
  const tables: Record<string, Table> = {}
  for (const [name, definition] of Object.entries(options.tables)) {
    if ((SYSTEM_TABLES as readonly string[]).includes(name)) throw new Error(`table name "${name}" is one of pomuku's own tables`)
    checkNames(name, definition.columns)
    tables[name] = { ...definition, name }
  }
  for (const key of Object.keys(options.userColumns ?? {})) {
    if (key in USER_COLUMNS) throw new Error(`users already has a "${key}" column`)
  }
  const renamed = Object.fromEntries(
    Object.entries(USER_COLUMNS).map(([key, column]) => [key, { ...column, header: options.userHeaders?.[key as keyof typeof USER_COLUMNS] ?? column.header }]),
  )
  const userColumns = { ...renamed, ...options.userColumns }
  checkNames('users', userColumns)
  for (const name of Object.keys(options.tabs ?? {})) {
    if (!NAME.test(name)) throw new Error(`tab name "${name}" must be letters and digits, starting with a lowercase letter`)
  }
  const users: Table = {
    name: 'users',
    tab: 'Users',
    // the id of a user is their email, lower-cased: the allowlist is looked up by it
    idHeader: 'Email',
    columns: userColumns,
    label: (row) => row.name || '',
    read: 'admin',
    write: 'admin',
    idGiven: true,
    cleanId: (email) => email.trim().toLowerCase(),
  }
  const validationTab = options.validationTab?.trim() || 'Validation'
  const synced = [users.tab, ...Object.values(tables).map((table) => table.tab), ...Object.values(options.tabs ?? {})]
  if (synced.includes(validationTab)) throw new Error(`the validation tab "${validationTab}" is a tab the sync reads; name another one`)
  return { tables, users, tabs: { ...options.tabs }, validationTab } as Schema<{ [K in keyof T]: T[K] & { name: K & string } }>
}

// --- validation -------------------------------------------------------------

export interface FieldError {
  field: string
  message: string
}

export type Validation<V> = { ok: true; value: V } | { ok: false; errors: FieldError[] }

const DAY = /^\d{4}-\d{2}-\d{2}$/

function isDay(value: string) {
  if (!DAY.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** One value against its column: the cleaned value, or what's wrong with it. */
export function validateValue(column: Column<any>, raw: unknown): { value: unknown } | { message: string } {
  let value = raw
  if (typeof value === 'string') value = value.trim()
  if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0 && column.kind === 'list')) value = null
  if (value === null) return column.required ? { message: 'is required' } : { value: null }

  switch (column.kind) {
    case 'text':
      if (typeof value !== 'string') return { message: 'must be text' }
      break
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return { message: 'must be a whole number' }
      break
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return { message: 'must be a number' }
      break
    case 'boolean':
      if (typeof value !== 'boolean') return { message: 'must be true or false' }
      break
    case 'date':
      if (typeof value !== 'string' || !isDay(value)) return { message: 'must be a date written as YYYY-MM-DD' }
      break
    case 'list': {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) return { message: 'must be a list of text values' }
      const items = (value as string[]).map((item) => item.trim()).filter(Boolean)
      if (items.length === 0) return column.required ? { message: 'is required' } : { value: null }
      value = items
      break
    }
    case 'json':
      break
  }

  if (column.oneOf) {
    const items = Array.isArray(value) ? (value as string[]) : [String(value)]
    const unknown = items.find((item) => !column.oneOf!.includes(item))
    if (unknown !== undefined) return { message: `"${unknown}" is not one of: ${column.oneOf.join(', ')}` }
  }
  const complaint = column.check?.(value)
  if (complaint) return { message: complaint }
  return { value }
}

/**
 * A whole row against its table. With `partial`, only the fields present are
 * checked, which is what an update sends. Fields the table doesn't have are
 * errors, so a typo in a field name isn't dropped silently.
 */
export function validateRow<T extends Pick<Table, 'columns'>>(
  table: T,
  input: unknown,
  options: { partial?: boolean } = {},
): Validation<Partial<InputOf<T['columns']>>> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: [{ field: '', message: 'must be an object of fields' }] }
  }
  const errors: FieldError[] = []
  const value: Record<string, unknown> = {}
  const given = input as Record<string, unknown>
  for (const key of Object.keys(given)) {
    if (!(key in table.columns) && !RESERVED.has(key)) errors.push({ field: key, message: 'is not a field of this table' })
  }
  for (const [key, column] of Object.entries(table.columns)) {
    if (options.partial && !(key in given)) continue
    const result = validateValue(column, given[key])
    if ('message' in result) errors.push({ field: key, message: result.message })
    else value[key] = result.value
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: value as Partial<InputOf<T['columns']>> }
}

// --- ids --------------------------------------------------------------------

/** Leading articles skipped when an id is built from a title (en, it, es, fr). */
export const ARTICLES = [
  'the', 'a', 'an', 'il', 'lo', 'la', 'i', 'gli', 'le', 'l',
  'un', 'una', 'uno', 'el', 'los', 'las', 'les', 'une', 'des',
]

/**
 * Reduces text to three uppercase characters: accents and punctuation
 * stripped, leading articles dropped, digits kept, short results padded with X.
 */
export function threeOf(text: string): string {
  const words = String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((word) => word && !ARTICLES.includes(word))
  return (words.join('').toUpperCase().slice(0, 3) || 'XXX').padEnd(3, 'X')
}

/** A kebab-case slug of a name: `Olive oil` → `olive-oil`. */
export function slugOf(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// no 0/o or 1/i/l, so an id read aloud or copied by hand survives
const ID_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'

/** A short random id, with an optional prefix: `bk-7f3k2m9q`. */
export function randomId(prefix = '', length = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let id = ''
  for (const byte of bytes) id += ID_ALPHABET[byte % ID_ALPHABET.length]
  return prefix ? `${prefix}-${id}` : id
}

/** The id itself when it's free, otherwise the first free `id-2`, `id-3`, … */
export async function uniqueId(base: string, taken: (id: string) => Promise<boolean>): Promise<string> {
  if (!(await taken(base))) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`
    if (!(await taken(candidate))) return candidate
  }
}
