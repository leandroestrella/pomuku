/** The sign-in against the example app's real backend and a pretend google. */
import { createClient } from '@lndrstrll/pomuku-data'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ADMIN, memoryStorage, testBackend, type TestBackend } from '../../../examples/library/src/testing.js'
import { createAuth, decodeJwt } from './session.js'

let backend: TestBackend
beforeAll(async () => {
  backend = await testBackend()
})
afterAll(() => backend.dispose())
beforeEach(() => {
  Object.assign(backend.network, { offline: false, requests: [] })
})

/** The app as one page load: a client and a sign-in sharing what's kept on the device. */
function page(storage: ReturnType<typeof memoryStorage> = memoryStorage(), options: { now?: () => number; languages?: string[] } = {}) {
  const client = createClient({ baseUrl: 'https://api.example', app: 'library', storage, fetch: backend.fetch, retryDelaysMs: [] })
  const auth = createAuth({ client, app: 'library', storage, now: options.now, onLanguage: (language) => options.languages?.push(language) })
  return { client, auth, storage }
}
const signIn = async (auth: ReturnType<typeof page>['auth'], email = ADMIN, claims = {}) =>
  auth.credential(await backend.google.sign({ email, sub: `sub-${email}`, given_name: 'Ada', picture: 'https://pictures.example/ada.png', ...claims }))

describe('signing in', () => {
  it('starts as nobody, with nothing remembered', async () => {
    const { auth } = page()
    expect(auth.getState().status).toBe('anonymous')
    await auth.restore()
    expect(auth.getState()).toMatchObject({ status: 'anonymous', authorized: false, role: null })
    expect(backend.network.requests).toEqual([])
  })

  it("trades google's token for a session, remembers it, and sends it with every request after", async () => {
    const { auth, client, storage } = page()
    const seen: string[] = []
    auth.subscribe(() => seen.push(auth.getState().status))
    await signIn(auth, ADMIN, { name: 'Ada Lovelace' })

    // the name is the one on the app's list, which the backend took from google the first time
    expect(auth.getState()).toEqual({ status: 'signed-in', name: 'Ada Lovelace', picture: 'https://pictures.example/ada.png', authorized: true, role: 'admin', language: '', error: null })
    expect(seen).toEqual(['loading', 'signed-in'])
    const kept = JSON.parse(storage.getItem('library.session')!)
    expect(kept).toMatchObject({ account: `sub-${ADMIN}`, name: 'Ada Lovelace', role: 'admin' })
    expect(kept.token).toMatch(/^pms_/)
    // a private table now answers
    expect(await client.table('notes').list()).toEqual([])
  })

  it('says so when google knows someone the app does not, and remembers nothing', async () => {
    const { auth, storage } = page()
    await signIn(auth, 'eve@example.com', { given_name: 'Eve' })
    expect(auth.getState()).toMatchObject({ status: 'signed-in', authorized: false, name: 'Eve', role: null, error: null })
    expect(storage.getItem('library.session')).toBeNull()
  })

  it('goes back to nobody, with the reason, when the sign-in itself fails', async () => {
    const { auth } = page()
    await auth.credential('not-a-token')
    expect(auth.getState()).toMatchObject({ status: 'anonymous', error: 'invalid or expired token' })

    backend.network.offline = true
    await signIn(auth)
    expect(auth.getState().status).toBe('anonymous')
    expect(auth.getState().error).toContain('got no answer')
  })
})

describe('coming back', () => {
  it('opens signed in at once from what was remembered, then checks with the backend', async () => {
    const first = page()
    await signIn(first.auth)
    backend.network.requests.length = 0

    const second = page(first.storage)
    expect(second.auth.getState().status).toBe('loading')
    const checking = second.auth.restore()
    // before the backend has said anything
    expect(second.auth.getState()).toMatchObject({ status: 'signed-in', authorized: true, name: 'Ada Lovelace', role: 'admin' })
    await checking
    expect(backend.network.requests).toEqual(['GET /session'])
    expect(second.auth.getState().status).toBe('signed-in')
  })

  it('stays signed in when the backend cannot be reached', async () => {
    const first = page()
    await signIn(first.auth)
    backend.network.offline = true
    const second = page(first.storage)
    await second.auth.restore()
    expect(second.auth.getState()).toMatchObject({ status: 'signed-in', authorized: true })
    expect(first.storage.getItem('library.session')).not.toBeNull()
  })

  it('is nobody again when the backend no longer knows the session', async () => {
    const first = page()
    await signIn(first.auth)
    await backend.env.DB.prepare('DELETE FROM sessions').run()
    const second = page(first.storage)
    await second.auth.restore()
    expect(second.auth.getState().status).toBe('anonymous')
    expect(first.storage.getItem('library.session')).toBeNull()
  })

  it('does not even ask about a session that has run out, or is about to', async () => {
    const first = page()
    await signIn(first.auth)
    const { expiresAt } = JSON.parse(first.storage.getItem('library.session')!)
    backend.network.requests.length = 0
    first.storage.setItem(`library.data.table:notes.sub-${ADMIN}`, '[]')
    const later = page(first.storage, { now: () => new Date(expiresAt).getTime() - 30_000 })
    expect(later.auth.getState().status).toBe('anonymous')
    await later.auth.restore()
    expect(backend.network.requests).toEqual([])
    expect(first.storage.getItem('library.session')).toBeNull()
    // and the account's data doesn't stay on the device without it
    expect(first.storage.getItem(`library.data.table:notes.sub-${ADMIN}`)).toBeNull()
  })

  it('picks up what changed about the account meanwhile', async () => {
    const first = page()
    await signIn(first.auth)
    await backend.env.DB.prepare("UPDATE users SET name = 'Ada L.' WHERE id = ?").bind(ADMIN).run()
    const second = page(first.storage)
    await second.auth.restore()
    expect(second.auth.getState().name).toBe('Ada L.')
    expect(JSON.parse(first.storage.getItem('library.session')!).name).toBe('Ada L.')
    await backend.env.DB.prepare("UPDATE users SET name = 'Ada Lovelace' WHERE id = ?").bind(ADMIN).run()
  })
})

describe('while signed in', () => {
  it("saves the language on the account, and opens in it the next time", async () => {
    const first = page()
    await signIn(first.auth)
    await first.auth.setLanguage('it')
    expect(first.auth.getState().language).toBe('it')

    const languages: string[] = []
    const second = page(first.storage, { languages })
    await second.auth.restore()
    expect(languages[0]).toBe('it')
    await second.auth.setLanguage('')
    expect(second.auth.getState().language).toBe('')
  })

  it('is signed out when the backend refuses the session on any request', async () => {
    const { auth, client, storage } = page()
    await signIn(auth)
    await backend.env.DB.prepare('DELETE FROM sessions').run()
    await client.table('notes').list().catch(() => undefined)
    expect(auth.getState().status).toBe('anonymous')
    expect(storage.getItem('library.session')).toBeNull()
  })

  it("signs out: the session ends on the backend, and the account's data leaves the device", async () => {
    const { auth, client, storage } = page()
    await signIn(auth)
    await client.table('notes', { scope: 'account' }).list()
    await client.table('books').list()
    const { token } = JSON.parse(storage.getItem('library.session')!)

    await auth.signOut()
    expect(auth.getState()).toMatchObject({ status: 'anonymous', authorized: false, name: '' })
    expect([...storage.data.keys()]).toEqual(['library.data.table:books'])
    const reused = createClient({ baseUrl: 'https://api.example', app: 'library', storage: null, fetch: backend.fetch })
    reused.signIn({ token, account: 'x' })
    await expect(reused.table('notes').list()).rejects.toMatchObject({ status: 401 })
  })
})

it('runs a demo as its sample person, with no backend and no google', async () => {
  const client = createClient({ baseUrl: 'https://api.example', app: 'library', storage: null, fetch: backend.fetch })
  const auth = createAuth({ client, app: 'library', storage: null, demo: { name: 'sample cook', language: 'en' } })
  await auth.restore()
  await auth.setLanguage('es')
  await auth.signOut()
  expect(auth.getState()).toMatchObject({ status: 'signed-in', authorized: true, name: 'sample cook', role: 'admin', language: 'es' })
  expect(backend.network.requests).toEqual([])
})

it('reads the claims of a token, accents included', () => {
  const claims = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ name: 'José Ñandú' })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  expect(decodeJwt(`x.${claims}.y`)).toEqual({ name: 'José Ñandú' })
})
