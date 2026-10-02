/**
 * What an app's tests need to run its backend for real: a d1 database from
 * wrangler's local runtime (the same engine cloudflare runs, counting rows the same way) and
 * a stand-in for google that signs id tokens the app will accept.
 */
import type { GoogleClaims, KeyFetcher } from './auth/google.js'
import { googleVerifier } from './auth/google.js'
import { base64url } from './auth/secrets.js'

/**
 * A fresh, empty d1 database, kept in memory. Needs `wrangler` installed, whose
 * local runtime provides it; call `dispose` when done.
 */
export async function testD1(): Promise<{ binding: D1Database; dispose: () => Promise<void> }> {
  const { getPlatformProxy } = await import('wrangler')
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  // wrangler reads bindings from a settings file, so a throwaway one names the database
  const dir = mkdtempSync(join(tmpdir(), 'pomuku-test-'))
  const configPath = join(dir, 'wrangler.json')
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'pomuku-test',
      compatibility_date: '2026-09-01',
      d1_databases: [{ binding: 'DB', database_name: 'test', database_id: '00000000-0000-0000-0000-000000000000' }],
    }),
  )
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath, persist: false })
  return {
    binding: proxy.env.DB,
    dispose: async () => {
      await proxy.dispose()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/**
 * A pretend google: `sign` makes an id token for the given claims, and
 * `verify` is the real verifier reading this key instead of google's.
 */
export async function testGoogle(clientId = 'test-client-id') {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const kid = 'test-key'
  const jwk = { ...((await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey), kid }
  const state = { fetches: 0 }
  const fetchKeys: KeyFetcher = async () => {
    state.fetches++
    return { keys: [jwk], maxAgeSeconds: 3600 }
  }
  const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)))

  async function sign(claims: GoogleClaims, header: Record<string, unknown> = {}): Promise<string> {
    const body = `${encode({ alg: 'RS256', kid, typ: 'JWT', ...header })}.${encode({
      iss: 'https://accounts.google.com',
      aud: clientId,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...claims,
    })}`
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(body))
    return `${body}.${base64url(new Uint8Array(signature))}`
  }

  return { clientId, sign, fetchKeys, state, verify: googleVerifier(fetchKeys) }
}

/** What a request cost the database, read from the answer's `server-timing` header. */
export function databaseUse(response: Response): { read: number; written: number; statements: number } {
  const header = response.headers.get('server-timing') ?? ''
  const pick = (name: string) => Number(new RegExp(`${name}=(\\d+)`).exec(header)?.[1] ?? 0)
  return { read: pick('read'), written: pick('written'), statements: pick('statements') }
}
