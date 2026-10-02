import { useEffect, useSyncExternalStore } from 'react'

// How many loading avatars are mounted right now. A module-level count rather
// than a context: the avatar is also a Suspense fallback, rendered wherever
// the tree is waiting, and it only has to say that it's there.
let shown = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function change(by: number) {
  shown = Math.max(0, shown + by)
  for (const listener of listeners) listener()
}

/** Counts the calling component as a loading avatar on screen while it's mounted. */
export function useCountAsLoadingAvatar() {
  useEffect(() => {
    change(1)
    return () => change(-1)
  }, [])
}

/** Whether any loading avatar is on screen. */
export function useLoadingAvatarShown(): boolean {
  return useSyncExternalStore(subscribe, () => shown > 0, () => false)
}
