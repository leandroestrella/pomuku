/**
 * The web apps' client for a pomuku backend.
 *
 * Every read is kept on the device as well as in memory, so a page opens on
 * the last copy at once (`peek`) while the fresh one is on its way, and is
 * told when it arrives (`onFresh`). A save changes those copies in place, so
 * a whole table is rarely read twice: the database counts every row it reads.
 *
 * Reads are shared while in flight and tried again when the backend can't be
 * reached. A save goes once: one that timed out may still have been carried
 * out. Tables opened with `offline` keep such a save in a queue instead of
 * failing, show it as done, and send it when the backend answers again.
 */
import { ApiError, OutdatedDataError, TransientApiError } from './errors.js'

/** The part of `localStorage` the client uses. */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key(index: number): string | null
  readonly length: number
}

export interface ClientOptions {
  /** The backend's address, without `/api/v1`. */
  baseUrl: string
  /** The app's name: what its copies on the device are filed under. */
  app: string
  /** Where copies are kept; `localStorage` when there is one. Null keeps nothing. */
  storage?: StorageLike | null
  fetch?: typeof fetch
  /** How long one attempt may take. */
  timeoutMs?: number
  /** The pauses before a read that got no answer is tried again. */
  retryDelaysMs?: number[]
  /** How long a read is answered from memory without asking again. */
  cacheMs?: number
  now?: () => number
}

/** A row as the backend returns it. */
export interface Row {
  id: string
  rev: number
  updatedAt: string
}

/** A row shown before the backend has it: a save waiting in the queue. */
export type Shown<R> = R & { pending?: true }

export interface QueuedSave {
  /** Names the save, so that sending it twice adds nothing. */
  id: string
  table: string
  op: 'create' | 'update' | 'remove'
  rowId: string
  fields: Record<string, unknown>
  rev?: number
  at: string
}

/** A queued save the backend refused once it could be sent. */
export interface QueueProblem {
  save: QueuedSave
  error: ApiError
}

/** One table of the backend, as a page uses it. */
export interface TableClient<R extends Row> {
  name: string
  /** Every row, from memory if read a moment ago, otherwise from the backend. */
  list(): Promise<Shown<R>[]>
  /** The copy kept on the device, to show at once; null when there is none. */
  peek(): Shown<R>[] | null
  /** Called with the rows whenever they change: a fresh read, a save, the queue going out. */
  onFresh(listener: (rows: Shown<R>[]) => void): () => void
  /** One row: from the table's copy when it's there, otherwise from the backend. */
  get(id: string): Promise<Shown<R> | null>
  create(fields: Partial<Omit<R, keyof Row>>): Promise<Shown<R>>
  /** Changes some fields. With `rev`, refused (`OutdatedDataError`) if the row was saved since. */
  update(id: string, fields: Partial<Omit<R, keyof Row>>, rev?: number): Promise<Shown<R>>
  remove(id: string, rev?: number): Promise<void>
  /** Takes a row the backend returned from an endpoint of the app's own, so that the table's copies show it. */
  keep(row: R): void
}

export interface TableOptions {
  /** Who the rows belong to: `account` copies are kept per signed-in account and dropped on sign-out. */
  scope?: 'public' | 'account'
  /** Keep saves that can't reach the backend in a queue, instead of failing. */
  offline?: boolean
}

type Envelope = { ok: true; [key: string]: unknown } | { ok: false; error: string; details?: unknown }
type Listener<T> = (value: T) => void

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const clone = <T>(value: T): T => structuredClone(value)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function createClient(options: ClientOptions) {
  const base = `${options.baseUrl.replace(/\/$/, '')}/api/v1`
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const request = options.fetch ?? ((input, init) => fetch(input, init))
  const timeoutMs = options.timeoutMs ?? 15_000
  const retryDelays = options.retryDelaysMs ?? [1_000, 3_000]
  const cacheMs = options.cacheMs ?? 30_000
  const now = options.now ?? Date.now
  const prefix = `${options.app}.`

  let token: string | null = null
  let account: string | null = null
  const unauthorized = new Set<() => void>()

  // --- transport ------------------------------------------------------------

  /** One attempt: the answer's fields, or the error that says what kind of failure it was. */
  async function attempt<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    let response: Response
    try {
      response = await request(`${base}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new TransientApiError(`the request got no answer: ${String(error)}`)
    }
    let payload: Envelope
    try {
      payload = (await response.json()) as Envelope
    } catch {
      throw new TransientApiError(`the answer was not json (${response.status})`, response.status)
    }
    if (payload?.ok === true) {
      const { ok: _ok, ...rest } = payload
      return rest as T
    }
    const message = payload?.error ?? `the backend answered ${response.status}`
    if (response.status >= 500) throw new TransientApiError(message, response.status)
    if (response.status === 409) throw new OutdatedDataError(message, (payload.details as { row?: unknown } | undefined)?.row ?? null)
    if (response.status === 401 && token) for (const listener of unauthorized) listener()
    throw new ApiError(response.status, message, payload?.details)
  }

  const inFlight = new Map<string, Promise<unknown>>()

  /** A read: shared with any identical one on its way, and tried again while the backend can't be reached. */
  function get<T>(path: string): Promise<T> {
    const key = `${token ?? ''} ${path}`
    const pending = inFlight.get(key)
    if (pending) return pending as Promise<T>
    const run = (async () => {
      for (let i = 0; ; i++) {
        try {
          return await attempt<T>('GET', path)
        } catch (error) {
          if (!(error instanceof TransientApiError) || i >= retryDelays.length) throw error
          await sleep(retryDelays[i]!)
        }
      }
    })().finally(() => inFlight.delete(key))
    inFlight.set(key, run)
    return run
  }

  // --- copies ---------------------------------------------------------------

  const memory = new Map<string, { value: unknown; expires: number }>()
  const listeners = new Map<string, Set<Listener<unknown>>>()
  const scopes = new Map<string, 'public' | 'account'>()

  /** Where a copy lives on the device; an account's copies only while it is signed in. */
  function deviceKey(key: string): string | null {
    if (scopes.get(key) !== 'account') return `${prefix}data.${key}`
    return account ? `${prefix}data.${key}.${account}` : null
  }

  function readDevice<T>(key: string): T | null {
    const where = deviceKey(key)
    if (!storage || !where) return null
    try {
      const json = storage.getItem(where)
      return json === null ? null : (JSON.parse(json) as T)
    } catch {
      return null
    }
  }

  function writeDevice(key: string, value: unknown): void {
    const where = deviceKey(key)
    if (!storage || !where) return
    try {
      storage.setItem(where, JSON.stringify(value))
    } catch {
      // storage full or blocked: the page just waits for the network next time
    }
  }

  function announce(key: string): void {
    const set = listeners.get(key)
    if (set?.size) for (const listener of set) listener(shownValue(key))
  }

  /** Keeps a value the backend returned, in memory and on the device, and tells whoever is showing it. */
  function remember<T>(key: string, value: T): T {
    memory.set(key, { value: clone(value), expires: now() + cacheMs })
    writeDevice(key, value)
    announce(key)
    return value
  }

  /** The latest copy there is, however old; null when there is none. */
  function copyOf<T>(key: string): T | null {
    const held = memory.get(key)
    return held ? (clone(held.value) as T) : readDevice<T>(key)
  }

  /** A copy as a page should show it: with the saves still waiting in the queue applied. */
  function shownValue(key: string): unknown {
    const value = copyOf<unknown>(key)
    const table = key.startsWith('table:') ? key.slice(6) : null
    return table && Array.isArray(value) ? applyQueue(table, value as Row[]) : value
  }

  async function read<T>(key: string, path: string, pick: (answer: any) => T, scope: 'public' | 'account' = 'public'): Promise<T> {
    scopes.set(key, scope)
    const held = memory.get(key)
    if (held && held.expires > now()) return shownValue(key) as T
    const reader = account
    const value = pick(await get(path))
    // the account changed while this was on its way: whoever is here now doesn't get a copy of it
    if (scope === 'account' && account !== reader) return value
    remember(key, value)
    return shownValue(key) as T
  }

  function subscribe<T>(key: string, listener: Listener<T>): () => void {
    const set = listeners.get(key) ?? new Set()
    set.add(listener as Listener<unknown>)
    listeners.set(key, set)
    return () => void set.delete(listener as Listener<unknown>)
  }

  // --- the queue of saves made while offline --------------------------------

  const queueKey = () => `${prefix}queue.${account ?? 'nobody'}`
  const queueListeners = new Set<Listener<QueuedSave[]>>()
  const problemListeners = new Set<Listener<QueueProblem>>()
  let flushing: Promise<void> | null = null

  function queue(): QueuedSave[] {
    if (!storage) return memoryQueues.get(queueKey()) ?? []
    try {
      return JSON.parse(storage.getItem(queueKey()) ?? '[]') as QueuedSave[]
    } catch {
      return []
    }
  }
  // without storage a queue only lasts as long as the page
  const memoryQueues = new Map<string, QueuedSave[]>()

  function saveQueue(saves: QueuedSave[]): void {
    memoryQueues.set(queueKey(), saves)
    try {
      if (saves.length) storage?.setItem(queueKey(), JSON.stringify(saves))
      else storage?.removeItem(queueKey())
    } catch {
      // storage blocked: the queue lasts as long as the page
    }
    for (const listener of queueListeners) listener(clone(saves))
    for (const table of new Set(saves.map((save) => save.table))) announce(`table:${table}`)
  }

  /** The rows as they will be once the queue has gone out. */
  function applyQueue<R extends Row>(table: string, rows: R[]): Shown<R>[] {
    let shown: Shown<R>[] = rows
    for (const save of queue()) {
      if (save.table !== table) continue
      if (save.op === 'create') shown = [...shown, { id: save.rowId, rev: 0, updatedAt: save.at, ...save.fields, pending: true } as unknown as Shown<R>]
      else if (save.op === 'remove') shown = shown.filter((row) => row.id !== save.rowId)
      else shown = shown.map((row) => (row.id === save.rowId ? { ...row, ...save.fields, pending: true } : row))
    }
    return shown
  }

  function enqueue(save: Omit<QueuedSave, 'id' | 'at'>, id: string = crypto.randomUUID()): QueuedSave {
    const queued: QueuedSave = { ...save, id, at: new Date(now()).toISOString() }
    saveQueue([...queue(), queued])
    return queued
  }

  /** Changes a table's copy in place, after a save the backend carried out. */
  function patchTable<R extends Row>(table: string, change: (rows: R[]) => R[]): void {
    const key = `table:${table}`
    const rows = copyOf<R[]>(key)
    if (!rows) return
    const held = memory.get(key)
    const next = change(rows)
    memory.set(key, { value: clone(next), expires: held?.expires ?? 0 })
    writeDevice(key, next)
    announce(key)
  }
  const put = <R extends Row>(table: string, row: R) =>
    patchTable<R>(table, (rows) => (rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row]))
  const drop = (table: string, id: string) => patchTable(table, (rows) => rows.filter((row) => row.id !== id))

  /** Sends one save. Throws what `attempt` throws. */
  async function send(save: Pick<QueuedSave, 'table' | 'op' | 'rowId' | 'fields' | 'rev'> & { id?: string }): Promise<Row | null> {
    const path = `/${save.table}`
    try {
      if (save.op === 'create') {
        const { row } = await attempt<{ row: Row }>('POST', path, save.fields, save.id ? { 'x-request-id': save.id } : {})
        put(save.table, row)
        return row
      }
      const one = `${path}/${encodeURIComponent(save.rowId)}`
      if (save.op === 'update') {
        const { row } = await attempt<{ row: Row }>('PATCH', one, save.rev === undefined ? save.fields : { ...save.fields, rev: save.rev })
        put(save.table, row)
        return row
      }
      await attempt('DELETE', save.rev === undefined ? one : `${one}?rev=${save.rev}`)
      drop(save.table, save.rowId)
      return null
    } catch (error) {
      // the latest row came with the refusal: the copies take it, so the page shows what the save ran into
      if (error instanceof OutdatedDataError && error.row) put(save.table, error.row as Row)
      throw error
    }
  }

  /**
   * Sends the queue, oldest first, stopping as soon as the backend can't be
   * reached. A save the backend refuses is dropped and reported; the copies
   * then show the backend's version again.
   */
  function flush(): Promise<void> {
    flushing ??= (async () => {
      // ids and revs of rows this run has just saved, for the queued saves that follow on the same rows
      const realIds = new Map<string, string>()
      const revs = new Map<string, number>()
      for (;;) {
        const [next] = queue()
        if (!next) return
        const rowId = realIds.get(next.rowId) ?? next.rowId
        const save = { ...next, rowId, rev: revs.get(rowId) ?? next.rev }
        try {
          const row = await send(save)
          if (row) {
            if (next.op === 'create') realIds.set(next.rowId, row.id)
            revs.set(row.id, row.rev)
          }
        } catch (error) {
          if (error instanceof TransientApiError) return
          const done = alreadyDone(save, error)
          if (done?.row) revs.set(rowId, done.row.rev)
          if (!done) for (const listener of problemListeners) listener({ save: next, error: error as ApiError })
        }
        // read again: saves may have joined the queue while this one was on its way.
        // those on a row made in this run are pointed at its real id
        saveQueue(
          queue()
            .filter((later) => later.id !== next.id)
            .map((later) => (realIds.has(later.rowId) ? { ...later, rowId: realIds.get(later.rowId)! } : later)),
        )
      }
    })().finally(() => {
      flushing = null
    })
    return flushing
  }

  /**
   * Whether a refusal only means the save had already been carried out: the
   * first try reached the backend and its answer was lost. An update finds the
   * row already holding its values; a removal finds the row already gone.
   */
  function alreadyDone(save: Pick<QueuedSave, 'op' | 'fields'>, error: unknown): { row?: Row } | null {
    if (save.op === 'update' && error instanceof OutdatedDataError && error.row) {
      const row = error.row as Row & Record<string, unknown>
      return Object.entries(save.fields).every(([key, value]) => same(row[key], value)) ? { row } : null
    }
    if (save.op === 'remove' && error instanceof ApiError && error.status === 404) return {}
    return null
  }

  // --- tables ---------------------------------------------------------------

  function table<R extends Row>(name: string, tableOptions: TableOptions = {}): TableClient<R> {
    const key = `table:${name}`
    const scope = tableOptions.scope ?? 'public'
    scopes.set(key, scope)

    /** A save that is queued when it can't be sent, and shown as done meanwhile. */
    async function save(op: QueuedSave['op'], rowId: string, fields: Record<string, unknown>, rev?: number): Promise<Shown<R> | null> {
      if (tableOptions.offline && queue().length) {
        // saves go out in the order they were made
        const queued = enqueue({ table: name, op, rowId: op === 'create' ? `pending:${crypto.randomUUID()}` : rowId, fields, rev })
        void flush()
        return shownRow(queued)
      }
      const id = op === 'create' ? crypto.randomUUID() : undefined
      try {
        return (await send({ table: name, op, rowId, fields, rev, id })) as R | null
      } catch (error) {
        if (!tableOptions.offline || !(error instanceof TransientApiError)) throw error
        // under the same name as the try that got no answer, so that if it did arrive, this one adds nothing
        return shownRow(enqueue({ table: name, op, rowId: op === 'create' ? `pending:${id}` : rowId, fields, rev }, id))
      }
    }

    function shownRow(queued: QueuedSave): Shown<R> | null {
      if (queued.op === 'remove') return null
      return (shownValue(key) as Shown<R>[] | null)?.find((row) => row.id === queued.rowId) ?? ({ id: queued.rowId, rev: 0, updatedAt: queued.at, ...queued.fields, pending: true } as unknown as Shown<R>)
    }

    return {
      name,
      list: () => read<Shown<R>[]>(key, `/${name}`, (answer) => answer.rows, scope),
      peek: () => shownValue(key) as Shown<R>[] | null,
      onFresh: (listener) => subscribe(key, listener),
      async get(id) {
        const held = (shownValue(key) as Shown<R>[] | null)?.find((row) => row.id === id)
        if (held) return held
        try {
          return (await get<{ row: R }>(`/${name}/${encodeURIComponent(id)}`)).row
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) return null
          throw error
        }
      },
      create: (fields) => save('create', '', fields) as Promise<Shown<R>>,
      update: (id, fields, rev) => save('update', id, fields, rev) as Promise<Shown<R>>,
      remove: (id, rev) => save('remove', id, {}, rev).then(() => undefined),
      keep: (row) => put(name, row),
    }
  }

  // --- who is signed in -----------------------------------------------------

  /**
   * Forgets everything read for an account, in memory and on the device: the
   * copies of pages not opened since this page loaded too, so they're found by
   * name rather than by what was read. Its queue of unsent saves stays.
   */
  function forgetAccount(whose: string | null): void {
    for (const [key, scope] of scopes) if (scope === 'account') memory.delete(key)
    inFlight.clear()
    if (!storage || !whose) return
    try {
      const kept = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      for (const key of kept) if (key?.startsWith(`${prefix}data.`) && key.endsWith(`.${whose}`)) storage.removeItem(key)
    } catch {
      // storage blocked: nothing was kept
    }
  }

  let visited = false

  return {
    table,
    /** A read of the app's own, kept and shown like a table's. */
    read: <T>(key: string, path: string, scope: 'public' | 'account' = 'public') => read<T>(key, path, (answer) => answer as T, scope),
    peek: <T>(key: string) => shownValue(key) as T | null,
    onFresh: subscribe,
    /** One request, with nothing kept: for the app's own endpoints and for signing in. */
    request: attempt,
    /** Whose token goes with every request from now on, and whose copies are shown. */
    signIn(session: { token: string; account: string }) {
      if (account !== null && account !== session.account) forgetAccount(account)
      token = session.token
      account = session.account
      if (queue().length) void flush()
    },
    signOut() {
      forgetAccount(account)
      token = null
      account = null
    },
    /** Drops an account's copies from the device when its sign-in ended while the app was closed. */
    forget: (whose: string) => forgetAccount(whose),
    /** Called when the backend refuses the token: the sign-in has ended. */
    onUnauthorized(listener: () => void) {
      unauthorized.add(listener)
      return () => void unauthorized.delete(listener)
    },
    /** Tells the backend someone opened the app, so it can look at the sheet. Once per page; never fails. */
    visit() {
      if (visited) return
      visited = true
      void attempt('POST', '/sync/visit').catch(() => undefined)
    },
    /** The saves waiting to be sent. */
    pending: () => clone(queue()),
    onPending(listener: Listener<QueuedSave[]>) {
      queueListeners.add(listener)
      return () => void queueListeners.delete(listener)
    },
    /** Called for each queued save the backend refused once it could be sent. */
    onProblem(listener: Listener<QueueProblem>) {
      problemListeners.add(listener)
      return () => void problemListeners.delete(listener)
    },
    flush,
  }
}

export type Client = ReturnType<typeof createClient>
