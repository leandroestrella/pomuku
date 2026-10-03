import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Auth, AuthState } from './session.js'

/**
 * The sign-in for react. Google's script is not loaded with the page: loading
 * it contacts google and sets its cookie, for visitors who may never sign in.
 * It loads only when someone asks to sign in (`startSignIn`).
 */
export interface AuthValue extends AuthState {
  /** True when the app runs on sample data, with no backend. */
  demo: boolean
  /** Whether google sign-in can work here: a client id is set. */
  configured: boolean
  googleReady: boolean
  googleLoading: boolean
  startSignIn: () => void
  signOut: () => void
  /** Saves the language on the account. */
  setLanguage: (language: string) => Promise<void>
  /** Draws google's own button into an element. */
  renderButton: (element: HTMLElement | null) => void
}

const AuthContext = createContext<AuthValue | null>(null)
const GSI_SRC = 'https://accounts.google.com/gsi/client'

/** Loads google's sign-in script, once. */
function loadGsi(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve()
    const fail = () => reject(new Error('failed to load google sign-in'))
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', fail)
      return
    }
    const script = document.createElement('script')
    script.src = GSI_SRC
    script.async = true
    script.onload = () => resolve()
    script.onerror = fail
    document.head.appendChild(script)
  })
}

export function AuthProvider({ auth, googleClientId, children }: { auth: Auth; googleClientId?: string; children: ReactNode }) {
  const state = useSyncExternalStore(auth.subscribe, auth.getState, auth.getState)
  const configured = !auth.demo && Boolean(googleClientId)
  const started = useRef(false)
  const [googleReady, setGoogleReady] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    void auth.restore()
  }, [auth])

  const startSignIn = useCallback(() => {
    if (!configured || started.current) return
    started.current = true
    setGoogleLoading(true)
    setLoadError(null)
    loadGsi()
      .then(() => {
        if (!window.google) throw new Error('failed to load google sign-in')
        window.google.accounts.id.initialize({
          client_id: googleClientId!,
          callback: (response) => void auth.credential(response.credential),
          auto_select: false,
          cancel_on_tap_outside: true,
        })
        setGoogleReady(true)
      })
      .catch((error: unknown) => {
        started.current = false
        setLoadError(String(error))
      })
      .finally(() => setGoogleLoading(false))
  }, [auth, configured, googleClientId])

  const signOut = useCallback(() => {
    window.google?.accounts.id.disableAutoSelect()
    void auth.signOut()
  }, [auth])

  const renderButton = useCallback((element: HTMLElement | null) => {
    if (element && window.google) {
      element.innerHTML = ''
      window.google.accounts.id.renderButton(element, { theme: 'outline', size: 'medium', shape: 'pill' })
    }
  }, [])

  const value = useMemo<AuthValue>(
    () => ({
      ...state,
      error: state.error ?? loadError,
      demo: auth.demo,
      configured,
      googleReady,
      googleLoading,
      startSignIn,
      signOut,
      setLanguage: auth.setLanguage,
      renderButton,
    }),
    [state, loadError, auth, configured, googleReady, googleLoading, startSignIn, signOut, renderButton],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthValue {
  const value = use(AuthContext)
  if (!value) throw new Error('useAuth must be used inside an AuthProvider')
  return value
}
