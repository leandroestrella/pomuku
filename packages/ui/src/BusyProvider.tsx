import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from 'react'

/**
 * A counted "something is being saved" flag, so several saves at once raise
 * one overlay and the last one to finish lowers it.
 */
interface BusyValue {
  busy: boolean
  begin: () => void
  end: () => void
}

const BusyContext = createContext<BusyValue | null>(null)

export function BusyProvider({ children }: { children: ReactNode }) {
  const count = useRef(0)
  const [busy, setBusy] = useState(false)

  const begin = useCallback(() => {
    count.current += 1
    setBusy(true)
  }, [])

  const end = useCallback(() => {
    count.current = Math.max(0, count.current - 1)
    if (count.current === 0) setBusy(false)
  }, [])

  const value = useMemo(() => ({ busy, begin, end }), [busy, begin, end])
  return <BusyContext value={value}>{children}</BusyContext>
}

export function useBusy(): BusyValue {
  const value = use(BusyContext)
  if (!value) throw new Error('useBusy must be used inside a BusyProvider')
  return value
}
