import { useCallback, useState } from 'react'
import { useBusy } from '../BusyProvider.js'

/**
 * One place for what a save goes through: its own busy and error, plus the
 * app-wide overlay, so no page writes it again and none forgets the `finally`.
 */
export function useWriteAction() {
  const global = useBusy()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const run = useCallback(
    async <T,>(save: () => Promise<T>, after?: (result: T) => void): Promise<boolean> => {
      setBusy(true)
      setError(null)
      global.begin()
      try {
        const result = await save()
        after?.(result)
        return true
      } catch (reason) {
        setError(reason)
        return false
      } finally {
        setBusy(false)
        global.end()
      }
    },
    [global],
  )

  return { run, busy, error }
}
