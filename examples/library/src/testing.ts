/**
 * The example backend for the web packages' tests: the real app on a d1
 * database, a pretend google, a `fetch` that reaches it and can be cut off,
 * and a `localStorage` in memory.
 */
import { d1, migrate } from '@lndrstrll/pomuku-server'
import { testD1, testGoogle } from '@lndrstrll/pomuku-server/testing'
import { schema } from './schema.js'
import { library } from './worker.js'

export const ADMIN = 'ada@example.com'

export function memoryStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size
    },
  }
}

export async function testBackend() {
  const database = await testD1()
  const google = await testGoogle()
  const env = { DB: database.binding, GOOGLE_CLIENT_ID: google.clientId, ADMIN_EMAILS: ADMIN }
  await migrate(d1(env.DB), schema)
  const app = library({ verifyGoogleToken: google.verify, sheets: () => null })
  // stands in for the worker's own context: nothing runs after an answer here
  const context = { waitUntil() {}, passThroughOnException() {} } as never
  /** What a test does to the connection. */
  const network = { offline: false, requests: [] as string[] }
  const viaNetwork: typeof fetch = async (input, init) => {
    const request = new Request(input, init)
    network.requests.push(`${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`)
    if (network.offline) throw new TypeError('fetch failed')
    return app.fetch(request, env, context)
  }
  /** A session token for someone, as signing in would give them. */
  const sessionFor = async (email = ADMIN) => {
    const response = await app.fetch(
      new Request('https://api.example/api/v1/session', { method: 'POST', body: JSON.stringify({ credential: await google.sign({ email }) }) }),
      env,
      context,
    )
    return ((await response.json()) as { token: string }).token
  }
  return { env, app, google, network, fetch: viaNetwork, sessionFor, dispose: database.dispose }
}

export type TestBackend = Awaited<ReturnType<typeof testBackend>>
