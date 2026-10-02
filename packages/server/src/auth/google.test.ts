import { describe, expect, it } from 'vitest'
import { testGoogle } from '../testing.js'
import { evaluateUser, googleVerifier } from './google.js'

describe('googleVerifier', () => {
  it('returns the claims of a token signed with one of the keys, fetching the keys once', async () => {
    const google = await testGoogle()
    const token = await google.sign({ email: 'ada@example.com' })
    expect((await google.verify(token))?.email).toBe('ada@example.com')
    await google.verify(token)
    expect(google.state.fetches).toBe(1)
  })

  it('refuses a token whose claims were changed after signing', async () => {
    const google = await testGoogle()
    const [header, , signature] = (await google.sign({ email: 'ada@example.com' })).split('.')
    const forged = btoa(JSON.stringify({ iss: 'https://accounts.google.com', email: 'eve@example.com' })).replace(/=+$/, '')
    expect(await google.verify(`${header}.${forged}.${signature}`)).toBeNull()
  })

  it('refuses a token signed by someone else', async () => {
    const google = await testGoogle()
    const other = await testGoogle()
    expect(await google.verify(await other.sign({ email: 'ada@example.com' }))).toBeNull()
  })

  it('refuses another issuer, another algorithm, and things that are not tokens', async () => {
    const google = await testGoogle()
    expect(await google.verify(await google.sign({ email: 'a@example.com', iss: 'https://evil.example' }))).toBeNull()
    expect(await google.verify(await google.sign({ email: 'a@example.com' }, { alg: 'none' }))).toBeNull()
    expect(await google.verify('not-a-token')).toBeNull()
    expect(await google.verify('a.b.c')).toBeNull()
    expect(await google.verify('')).toBeNull()
  })

  it('fetches the keys again for an unknown key, but at most once a minute', async () => {
    const google = await testGoogle()
    let clock = 0
    const verify = googleVerifier(google.fetchKeys, () => clock)
    const unknown = await google.sign({ email: 'a@example.com' }, { kid: 'rotated' })
    expect(await verify(unknown)).toBeNull()
    expect(await verify(unknown)).toBeNull()
    expect(google.state.fetches).toBe(1)
    clock = 61_000
    expect(await verify(unknown)).toBeNull()
    expect(google.state.fetches).toBe(2)
  })

  it('fetches the keys again once they are past their time', async () => {
    const google = await testGoogle()
    let clock = 0
    const verify = googleVerifier(google.fetchKeys, () => clock)
    const token = await google.sign({ email: 'a@example.com' })
    await verify(token)
    clock = 3600_000 + 1
    await verify(token)
    expect(google.state.fetches).toBe(2)
  })
})

describe('evaluateUser', () => {
  const now = 1_000
  const claims = { aud: 'client', email: 'Ada@Example.com ', email_verified: true, exp: now + 60 }
  const ada = { name: 'Ada', language: 'it', role: 'admin' }
  const find = (email: string) => (email === 'ada@example.com' ? ada : null)

  it('lets in someone on the allowlist, matching the email whatever its case', () => {
    expect(evaluateUser(claims, 'client', find, now)).toEqual({ authorized: true, email: 'ada@example.com', name: 'Ada', language: 'it', role: 'admin' })
  })

  it('falls back to the start of the email for a name, and to member for a role', () => {
    const result = evaluateUser(claims, 'client', () => ({ name: null, language: null, role: 'owner' }), now)
    expect(result).toMatchObject({ authorized: true, name: 'ada', language: '', role: 'member' })
  })

  it.each([
    ['no claims', null, 'client', 'invalid or expired token'],
    ['no client id on the server', claims, undefined, 'server missing GOOGLE_CLIENT_ID'],
    ['a token minted for another app', { ...claims, aud: 'other' }, 'client', 'token audience mismatch'],
    ['an unverified email', { ...claims, email_verified: false }, 'client', 'email not verified'],
    ['an expired token', { ...claims, exp: now }, 'client', 'token expired'],
    ['an email not on the list', { ...claims, email: 'eve@example.com' }, 'client', 'not on the allowlist'],
  ])('turns away %s', (_case, given, aud, reason) => {
    expect(evaluateUser(given, aud, find, now)).toMatchObject({ authorized: false, reason })
  })

  it('accepts email_verified written as text, as google sometimes sends it', () => {
    expect(evaluateUser({ ...claims, email_verified: 'true' }, 'client', find, now).authorized).toBe(true)
  })
})
