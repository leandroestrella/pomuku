/**
 * Who is using the app, kept apart from react so that it can be tested
 * against a real backend.
 *
 * Google vouches for a person once: the browser gets an id token from google
 * and trades it with the backend for a session, which is what every later
 * request carries. The session and what the backend said about the account
 * are remembered on the device, so the next visit opens signed in at once and
 * checks with the backend in the background.
 *
 *   anonymous                    nobody is signed in; public pages work
 *   signed-in, authorized        on the app's list: everything the role allows
 *   signed-in, not authorized    google knows them, the app's list doesn't;
 *                                private pages say so instead of asking to sign in
 *
 * A demo (an app running on sample data, with no backend) is signed in as its
 * sample person from the start.
 */
import { ApiError, TransientApiError, type Client, type StorageLike } from '@lndrstrll/pomuku-data'

export type AuthStatus = 'loading' | 'anonymous' | 'signed-in'
export type Role = 'member' | 'admin'

export interface AuthState {
  status: AuthStatus
  /** The name on the app's list, or google's before the backend has answered. */
  name: string
  /** Google's profile picture, when there is one. */
  picture: string
  /** Whether this person is on the app's list. */
  authorized: boolean
  role: Role | null
  /** The language saved on the account, or '' to follow the browser. */
  language: string
  /** Why the last sign-in didn't work, when it didn't. */
  error: string | null
}

interface Remembered {
  token: string
  expiresAt: string
  /** Google's id for the account: what the device's copies of its data are filed under. */
  account: string
  name: string
  picture: string
  language: string
  role: Role
}

interface SessionUser {
  name: string
  language: string
  role: Role
}

export interface AuthOptions {
  client: Client
  /** The app's name: the remembered session is filed under it. */
  app: string
  storage?: StorageLike | null
  now?: () => number
  /** Runs the app as this person, with no backend and no google. */
  demo?: { name: string; language?: string; role?: Role }
  /** Called with the account's saved language when it's learnt, for the app to switch to. */
  onLanguage?: (language: string) => void
}

const ANONYMOUS: AuthState = { status: 'anonymous', name: '', picture: '', authorized: false, role: null, language: '', error: null }
/** A session about to end is treated as ended, so that a restore never succeeds only for the next request to be refused. */
const MARGIN_MS = 60_000

/** Reads a token's claims without checking it: for the name and picture to show. The backend does the checking. */
export function decodeJwt(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? ''
  const bytes = Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
}

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function createAuth(options: AuthOptions) {
  const { client } = options
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const now = options.now ?? Date.now
  const key = `${options.app}.session`
  const listeners = new Set<() => void>()

  let state: AuthState = options.demo
    ? { ...ANONYMOUS, status: 'signed-in', authorized: true, name: options.demo.name, language: options.demo.language ?? '', role: options.demo.role ?? 'admin' }
    : { ...ANONYMOUS, status: recall() ? 'loading' : 'anonymous' }
  let session: Remembered | null = null

  function set(next: Partial<AuthState>) {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  function recall(): Remembered | null {
    try {
      const kept = JSON.parse(storage?.getItem(key) ?? 'null') as Remembered | null
      if (!kept?.token || new Date(kept.expiresAt).getTime() <= now() + MARGIN_MS) {
        storage?.removeItem(key)
        // the sign-in ended while the app was closed: what it left on the device goes, as when signing out
        if (kept?.account) client.forget(kept.account)
        return null
      }
      return kept
    } catch {
      return null
    }
  }

  function remember(next: Remembered | null) {
    session = next
    try {
      if (next) storage?.setItem(key, JSON.stringify(next))
      else storage?.removeItem(key)
    } catch {
      // storage blocked: the sign-in just won't outlast the page
    }
  }

  function signedIn(kept: Remembered) {
    client.signIn({ token: kept.token, account: kept.account })
    remember(kept)
    set({ status: 'signed-in', authorized: true, name: kept.name, picture: kept.picture, language: kept.language, role: kept.role, error: null })
    if (kept.language) options.onLanguage?.(kept.language)
  }

  function drop(error: string | null = null) {
    client.signOut()
    remember(null)
    set({ ...ANONYMOUS, error })
  }

  // the backend refused the session on some request: it ended, or the person was taken off the list
  client.onUnauthorized(() => {
    if (session) drop()
  })

  /**
   * On page load: picks up a remembered session, signed in at once, and asks
   * the backend in the background whether it still stands. A backend that
   * can't be reached changes nothing: the session is still good.
   */
  async function restore(): Promise<void> {
    if (options.demo) return
    const kept = recall()
    if (!kept) return set({ ...ANONYMOUS })
    signedIn(kept)
    try {
      const { user } = await client.request<{ user: SessionUser }>('GET', '/session')
      if (session?.token === kept.token) signedIn({ ...kept, ...user })
    } catch (error) {
      if (!(error instanceof TransientApiError) && session?.token === kept.token) drop()
    }
  }

  /** Google vouched for someone: trades its id token for a session with the backend. */
  async function credential(idToken: string): Promise<void> {
    let claims: Record<string, unknown> = {}
    try {
      claims = decodeJwt(idToken)
    } catch {
      // not readable here; the backend will say what's wrong with it
    }
    const google = { name: String(claims.given_name ?? claims.name ?? ''), picture: String(claims.picture ?? '') }
    set({ status: 'loading', error: null })
    try {
      const answer = await client.request<{ token: string; expiresAt: string; user: SessionUser }>('POST', '/session', { credential: idToken })
      signedIn({ token: answer.token, expiresAt: answer.expiresAt, account: String(claims.sub ?? ''), picture: google.picture, ...answer.user })
    } catch (error) {
      // google knows them, the app's list doesn't: signed in, to nothing
      if (error instanceof ApiError && error.status === 403) set({ ...ANONYMOUS, status: 'signed-in', ...google })
      else drop(error instanceof Error ? error.message : String(error))
    }
  }

  async function signOut(): Promise<void> {
    if (options.demo) return
    if (session) await client.request('DELETE', '/session').catch(() => undefined)
    drop()
  }

  /** Saves the language on the account, so the app opens in it on the next device too. */
  async function setLanguage(language: string): Promise<void> {
    if (options.demo || !session) return set({ language })
    const { user } = await client.request<{ user: SessionUser }>('PATCH', '/session', { language: language || null })
    remember({ ...session, ...user })
    set({ language: user.language, name: user.name })
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    restore,
    credential,
    signOut,
    setLanguage,
    demo: Boolean(options.demo),
  }
}

export type Auth = ReturnType<typeof createAuth>
