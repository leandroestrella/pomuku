/**
 * The client for react: a table's rows as state, opening on the copy kept on
 * the device and following every change after that.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { Client, QueuedSave, Row, Shown, TableClient } from './client.js'

export interface TableState<R extends Row> {
  /** The rows to show: the device's copy at first, then the backend's. Null while there is nothing to show yet. */
  rows: Shown<R>[] | null
  /** True until the backend has answered once, whether or not a copy is being shown meanwhile. */
  loading: boolean
  /** Why the backend couldn't be read, when it couldn't. A copy may still be showing. */
  error: Error | null
  /** Reads again, for a "try again" button. */
  refresh: () => void
}

export function useTable<R extends Row>(table: TableClient<R>): TableState<R> {
  const [rows, setRows] = useState<Shown<R>[] | null>(() => table.peek())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    setRows(table.peek())
    setLoading(true)
    setError(null)
    const stop = table.onFresh((fresh) => current && setRows(fresh))
    table.list().then(
      (fresh) => {
        if (!current) return
        setRows(fresh)
        setLoading(false)
      },
      (reason: unknown) => {
        if (!current) return
        setError(reason instanceof Error ? reason : new Error(String(reason)))
        setLoading(false)
      },
    )
    return () => {
      current = false
      stop()
    }
  }, [table, attempt])

  const refresh = useCallback(() => setAttempt((n) => n + 1), [])
  return { rows, loading, error, refresh }
}

/** The saves still waiting to be sent, for a "3 changes not sent yet" note. */
export function usePending(client: Client): QueuedSave[] {
  const [pending, setPending] = useState(() => client.pending())
  useEffect(() => {
    setPending(client.pending())
    return client.onPending(setPending)
  }, [client])
  return pending
}

function subscribeOnline(listener: () => void) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

/** Whether the browser thinks it's online. Sends the queue each time it comes back. */
export function useOnline(client?: Client): boolean {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true)
  useEffect(() => {
    if (online) void client?.flush()
  }, [online, client])
  return online
}
