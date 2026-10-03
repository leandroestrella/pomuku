// @vitest-environment happy-dom
/** The sign-in control and the wall, drawn for each state a visitor can be in. */
import { createClient } from '@lndrstrll/pomuku-data'
import { createI18n } from '@lndrstrll/pomuku-i18n'
import { MascotProvider, TooltipProvider } from '@lndrstrll/pomuku-ui'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ADMIN, memoryStorage, testBackend, type TestBackend } from '../../../examples/library/src/testing.js'
import { AuthBar, AuthProvider, createAuth, Private, useAuth } from './index.js'

let backend: TestBackend
beforeAll(async () => {
  backend = await testBackend()
})
afterAll(() => backend.dispose())
afterEach(cleanup)

const i18n = createI18n({ app: 'library', resources: { en: {}, it: {}, es: {} }, language: 'en' })

function setup(options: { demo?: boolean; clientId?: string } = {}) {
  const storage = memoryStorage()
  const client = createClient({ baseUrl: 'https://api.example', app: 'library', storage, fetch: backend.fetch })
  const auth = createAuth({ client, app: 'library', storage, demo: options.demo ? { name: 'sample reader' } : undefined })
  const ui = (children: ReactNode) => (
    <I18nextProvider i18n={i18n}>
      <TooltipProvider>
        <MascotProvider images={{ still: '/mascot.png' }}>
          <AuthProvider auth={auth} googleClientId={options.clientId ?? backend.google.clientId}>
            {children}
          </AuthProvider>
        </MascotProvider>
      </TooltipProvider>
    </I18nextProvider>
  )
  return { auth, ui }
}
const signIn = (auth: ReturnType<typeof setup>['auth'], email: string) =>
  act(async () => auth.credential(await backend.google.sign({ email, sub: email, given_name: email.split('@')[0], picture: 'https://pictures.example/p.png' })))

describe('the sign-in control', () => {
  it('offers to sign in, without loading google until asked', async () => {
    const { ui } = setup()
    await act(async () => void render(ui(<AuthBar />)))
    expect(screen.getByRole('button').textContent).toBe('sign in')
    expect(document.querySelector('script[src*="accounts.google.com"]')).toBeNull()
  })

  it('shows who is signed in, and a way out', async () => {
    const { auth, ui } = setup()
    await act(async () => void render(ui(<AuthBar />)))
    await signIn(auth, ADMIN)
    expect(screen.getByText('ada')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'sign out' })).toBeTruthy()
    expect(document.querySelector('img')!.getAttribute('src')).toBe('https://pictures.example/p.png')

    await act(async () => auth.signOut())
    expect(screen.getByRole('button').textContent).toBe('sign in')
  })

  it('says when the account is not on the list', async () => {
    const { auth, ui } = setup()
    await act(async () => void render(ui(<AuthBar />)))
    await signIn(auth, 'eve@example.com')
    expect(screen.getByText('not on the list')).toBeTruthy()
  })

  it('says a demo is one, and says when sign-in has not been set up', async () => {
    const demo = setup({ demo: true })
    await act(async () => void render(demo.ui(<AuthBar />)))
    expect(screen.getByText('sample data')).toBeTruthy()
    cleanup()
    const unset = setup({ clientId: '' })
    await act(async () => void render(unset.ui(<AuthBar />)))
    expect(screen.getByText('sign-in not configured yet')).toBeTruthy()
  })
})

describe('a private page', () => {
  function Page() {
    return <p>the private page, for {useAuth().name}</p>
  }

  it('asks a visitor to sign in, tells a stranger they are not on the list, and opens for someone who is', async () => {
    const { auth, ui } = setup()
    await act(async () => void render(ui(<Private><Page /></Private>)))
    expect(screen.getByText('sign in, top right, to see it.')).toBeTruthy()
    expect(document.querySelector('img')!.getAttribute('src')).toBe('/mascot.png')

    await signIn(auth, 'eve@example.com')
    expect(screen.getByText(/isn't on the list/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'sign out' })).toBeTruthy()

    await signIn(auth, ADMIN)
    expect(screen.getByText(/the private page, for/)).toBeTruthy()
  })

  it('keeps an admin page from a member', async () => {
    await backend.env.DB.prepare("INSERT OR IGNORE INTO users (id, name, role, rev, updated_at) VALUES ('bob@example.com', 'Bob', 'member', 1, '2026-01-01')").run()
    const { auth, ui } = setup()
    await act(async () => void render(ui(<Private role="admin"><Page /></Private>)))
    await signIn(auth, 'bob@example.com')
    expect(screen.queryByText(/the private page/)).toBeNull()
    await signIn(auth, ADMIN)
    expect(screen.getByText(/the private page/)).toBeTruthy()
  })

  it('opens in a demo', async () => {
    const { ui } = setup({ demo: true })
    await act(async () => void render(ui(<Private><Page /></Private>)))
    expect(screen.getByText('the private page, for sample reader')).toBeTruthy()
  })
})
