/**
 * Google sign-in, checked here instead of by a round trip to google.
 *
 * The browser gets an id token from google and sends it once. Its signature is
 * verified against google's published keys, which are fetched rarely and kept
 * for as long as google says they're good for. What the claims then mean for
 * this app is decided by `evaluateUser`, which is pure so that every way of
 * being turned away is tested:
 *
 *   no token, bad signature, wrong issuer → invalid or expired token
 *   no client id set on the server        → the server fails closed
 *   minted for another app                → audience mismatch
 *   unverified email                      → rejected
 *   past its `exp`                        → expired
 *   email not on the users table          → not on the allowlist
 */
import { fromBase64url } from './secrets.js'

export interface GoogleClaims {
  iss?: string
  aud?: string
  email?: string
  email_verified?: boolean | string
  exp?: number | string
  /** Google's own id for the account, the same whatever its email becomes. */
  sub?: string
  name?: string
  given_name?: string
  picture?: string
}

export interface GoogleKeys {
  keys: (JsonWebKey & { kid?: string })[]
  /** How long google says the keys can be kept. */
  maxAgeSeconds: number
}

export type KeyFetcher = () => Promise<GoogleKeys>

/** Checks a token's signature and returns its claims, or null. Says nothing about who it's for. */
export type TokenVerifier = (token: string) => Promise<GoogleClaims | null>

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com']

export const fetchGoogleKeys: KeyFetcher = async () => {
  const response = await fetch(CERTS_URL)
  if (!response.ok) throw new Error(`google's keys answered ${response.status}`)
  const maxAge = /max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')
  const body = (await response.json()) as { keys: GoogleKeys['keys'] }
  return { keys: body.keys, maxAgeSeconds: maxAge ? Number(maxAge[1]) : 3600 }
}

function parsePart<T>(part: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64url(part))) as T
  } catch {
    return null
  }
}

/**
 * A verifier that keeps google's keys between requests. A token signed with a
 * key that isn't among them triggers one fresh fetch, at most once a minute,
 * which covers google rotating its keys early.
 */
export function googleVerifier(fetchKeys: KeyFetcher = fetchGoogleKeys, now: () => number = Date.now): TokenVerifier {
  let cache: { keys: Map<string, CryptoKey>; fetchedAt: number; expiresAt: number } | null = null

  async function load() {
    const { keys, maxAgeSeconds } = await fetchKeys()
    const imported = new Map<string, CryptoKey>()
    for (const jwk of keys) {
      if (!jwk.kid || jwk.kty !== 'RSA') continue
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
      imported.set(jwk.kid, key)
    }
    cache = { keys: imported, fetchedAt: now(), expiresAt: now() + maxAgeSeconds * 1000 }
    return cache
  }

  return async (token) => {
    const [headerPart, payloadPart, signaturePart, ...rest] = String(token ?? '').split('.')
    if (!headerPart || !payloadPart || !signaturePart || rest.length) return null
    const header = parsePart<{ alg?: string; kid?: string }>(headerPart)
    const claims = parsePart<GoogleClaims>(payloadPart)
    if (!header || !claims || header.alg !== 'RS256' || !header.kid) return null

    let keys = cache && cache.expiresAt > now() ? cache : await load()
    if (!keys.keys.has(header.kid) && now() - keys.fetchedAt > 60_000) keys = await load()
    const key = keys.keys.get(header.kid)
    if (!key) return null

    let signature: Uint8Array<ArrayBuffer>
    try {
      signature = fromBase64url(signaturePart)
    } catch {
      return null
    }
    const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`)
    const genuine = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signed)
    if (!genuine || !ISSUERS.includes(claims.iss ?? '')) return null
    return claims
  }
}

export interface AllowedUser {
  name: string | null
  language: string | null
  role: string | null
}

export type SignInDecision =
  | { authorized: true; email: string; name: string; language: string; role: 'member' | 'admin' }
  | { authorized: false; email: string; reason: string }

/**
 * Decides whether verified claims belong to someone allowed in.
 * @param claims what the verifier returned, or null when it refused the token
 * @param expectedAud the google client id this backend accepts
 * @param findUser looks an email up on the allowlist
 */
export function evaluateUser(
  claims: GoogleClaims | null,
  expectedAud: string | undefined,
  findUser: (email: string) => AllowedUser | null,
  nowSeconds: number,
): SignInDecision {
  const deny = (email: string, reason: string): SignInDecision => ({ authorized: false, email, reason })
  if (!claims || !claims.email) return deny('', 'invalid or expired token')
  const email = String(claims.email).trim().toLowerCase()
  if (!expectedAud) return deny(email, 'server missing GOOGLE_CLIENT_ID')
  if (claims.aud !== expectedAud) return deny(email, 'token audience mismatch')
  if (claims.email_verified !== true && String(claims.email_verified) !== 'true') return deny(email, 'email not verified')
  const exp = Number(claims.exp)
  if (!Number.isFinite(exp) || exp <= nowSeconds) return deny(email, 'token expired')
  const user = findUser(email)
  if (!user) return deny(email, 'not on the allowlist')
  return {
    authorized: true,
    email,
    name: user.name || email.split('@')[0]!,
    language: user.language ?? '',
    role: user.role === 'admin' ? 'admin' : 'member',
  }
}
