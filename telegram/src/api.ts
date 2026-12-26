/** One app's api, as one person: their access token goes with every request. */
export class AppError extends Error {
  /** The http status, or 0 when no answer came: then nobody knows whether a write was made. */
  readonly status: number
  /** Whether the message is the app's own words, fit for the person to read. */
  readonly said: boolean
  constructor(status: number, message = '') {
    super(message || `HTTP ${status}`)
    this.status = status
    this.said = message !== ''
  }
  /** Whether a write that failed this way may have been made all the same. */
  get unsure() {
    return this.status === 0 || this.status >= 500
  }
}

/** The longest wait: reading a recipe's page and having a model write it out takes a while. */
const WAIT_MS = 60_000

export interface App {
  get: <T>(path: string) => Promise<T>
  send: <T>(method: string, path: string, body?: unknown, requestId?: string) => Promise<T>
}

export function appAt(url: string, token: string, request: typeof fetch): App {
  async function send<T>(method: string, path: string, body?: unknown, requestId?: string): Promise<T> {
    let response: Response
    let answer: ({ ok?: boolean; error?: string } & T) | null
    try {
      response = await request(`${url}/api/v1${path}`, {
        method,
        headers: {
          authorization: `bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(requestId ? { 'x-request-id': requestId } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(WAIT_MS),
      })
      answer = (await response.json().catch(() => null)) as typeof answer
    } catch {
      throw new AppError(0)
    }
    if (!response.ok || !answer?.ok) throw new AppError(response.ok ? 502 : response.status, answer?.error)
    return answer
  }
  return { send, get: (path) => send('GET', path) }
}
