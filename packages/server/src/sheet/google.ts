/**
 * The google sheet, reached with a service account: an account of its own
 * that the sheet is shared with, so no person has to be signed in.
 *
 * `Sheets` is the little the sync asks of a spreadsheet; `googleSheets` is
 * that over google's rest apis. Cells are written as they are (never parsed
 * as if typed, so text starting with `=` stays text) and read unformatted;
 * only a day is entered as a person would type it, to become a date cell.
 */
import { base64url } from '../auth/secrets.js'
import { a1, type Cell } from './cells.js'

export interface Range {
  tab: string
  /** `1:1`, `C:C`, `C5`, `A7:K7`; the whole tab when left out. */
  range?: string
}

/** Cells to write to a range. */
export interface Written extends Range {
  values: Cell[][]
  /**
   * Entered as a person would type them, so the sheet makes of them what it
   * would: a day becomes a date cell, shown in the format the cell already has.
   * Only for values that can never read as a formula; everything else is
   * written as it is.
   */
  typed?: boolean
}

export interface Sheets {
  /** When the spreadsheet was last changed, by anyone. */
  modifiedTime(): Promise<string>
  /** The values of each range, by rows; null for a tab that doesn't exist. */
  read(ranges: Range[]): Promise<(Cell[][] | null)[]>
  /** Writes cells; one that is null is left as it was. */
  write(data: Written[]): Promise<void>
  /** Adds rows below the last one of the tab, and says which row the first of them became. A cell that is null is left empty. */
  append(tab: string, rows: Cell[][]): Promise<number>
  deleteRows(tab: string, rowNumbers: number[]): Promise<void>
  addTab(tab: string, header: string[]): Promise<void>
  clear(range: Range): Promise<void>
}

export interface ServiceAccount {
  client_email: string
  private_key: string
  token_uri?: string
}

export interface AccessToken {
  token: string
  /** Milliseconds since 1970. */
  expiresAt: number
}

/** Where an access token is kept between requests, so that it's asked for about once an hour. */
export interface TokenCache {
  get(): Promise<AccessToken | null>
  set(token: AccessToken): Promise<void>
}

const SCOPES = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.metadata.readonly'
const TOKEN_URI = 'https://oauth2.googleapis.com/token'

/** Signs the request a service account trades for an access token. */
export async function signAssertion(account: ServiceAccount, nowSeconds: number): Promise<string> {
  const pem = account.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const der = Uint8Array.from(atob(pem), (char) => char.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)))
  const body = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: account.client_email,
    scope: SCOPES,
    aud: account.token_uri ?? TOKEN_URI,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  })}`
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body))
  return `${body}.${base64url(new Uint8Array(signature))}`
}

export interface GoogleSheetsOptions {
  spreadsheetId: string
  account: ServiceAccount
  cache?: TokenCache
  fetch?: typeof fetch
  now?: () => number
}

export function googleSheets(options: GoogleSheetsOptions): Sheets {
  const { spreadsheetId, account, cache } = options
  const request = options.fetch ?? ((input, init) => fetch(input, init))
  const now = options.now ?? Date.now
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`
  let held: AccessToken | null = null
  let tabIds: Map<string, number> | null = null

  async function token(): Promise<string> {
    const fresh = (candidate: AccessToken | null) => candidate && candidate.expiresAt - 60_000 > now()
    if (fresh(held)) return held!.token
    const kept = cache ? await cache.get() : null
    if (fresh(kept)) return (held = kept)!.token

    const response = await request(account.token_uri ?? TOKEN_URI, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: await signAssertion(account, Math.floor(now() / 1000)),
      }).toString(),
    })
    if (!response.ok) throw new Error(`google refused the service account: ${response.status} ${await response.text()}`)
    const body = (await response.json()) as { access_token: string; expires_in: number }
    held = { token: body.access_token, expiresAt: now() + body.expires_in * 1000 }
    await cache?.set(held)
    return held.token
  }

  async function call<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const response = await request(url, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${await token()}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    if (!response.ok) throw Object.assign(new Error(`google answered ${response.status}: ${await response.text()}`), { status: response.status })
    return (await response.json()) as T
  }

  async function tabs(refresh = false): Promise<Map<string, number>> {
    if (tabIds && !refresh) return tabIds
    const body = await call<{ sheets: { properties: { title: string; sheetId: number } }[] }>(`${base}?fields=sheets.properties(title,sheetId)`)
    return (tabIds = new Map(body.sheets.map((sheet) => [sheet.properties.title, sheet.properties.sheetId])))
  }

  async function batchGet(ranges: Range[]): Promise<Cell[][][]> {
    if (ranges.length === 0) return []
    const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER', majorDimension: 'ROWS' })
    for (const range of ranges) query.append('ranges', a1(range.tab, range.range))
    const body = await call<{ valueRanges: { values?: Cell[][] }[] }>(`${base}/values:batchGet?${query}`)
    return body.valueRanges.map((range) => range.values ?? [])
  }

  return {
    async modifiedTime() {
      const body = await call<{ modifiedTime: string }>(
        `https://www.googleapis.com/drive/v3/files/${spreadsheetId}?fields=modifiedTime&supportsAllDrives=true`,
      )
      return body.modifiedTime
    },

    async read(ranges) {
      try {
        return await batchGet(ranges)
      } catch (error) {
        // google refuses the whole request when one tab doesn't exist; find
        // which, and ask again for the rest
        if ((error as { status?: number }).status !== 400) throw error
        const existing = await tabs(true)
        const found = ranges.filter((range) => existing.has(range.tab))
        if (found.length === ranges.length) throw error
        const values = await batchGet(found)
        return ranges.map((range) => (existing.has(range.tab) ? values[found.indexOf(range)]! : null))
      }
    },

    async write(data) {
      for (const [valueInputOption, typed] of [['RAW', false], ['USER_ENTERED', true]] as const) {
        const cells = data.filter((item) => Boolean(item.typed) === typed)
        if (cells.length === 0) continue
        await call(`${base}/values:batchUpdate`, {
          method: 'POST',
          body: { valueInputOption, data: cells.map(({ tab, range, values }) => ({ range: a1(tab, range), values })) },
        })
      }
    },

    async append(tab, rows) {
      if (rows.length === 0) return 0
      const answer = await call<{ updates?: { updatedRange?: string } }>(
        `${base}/values/${encodeURIComponent(a1(tab))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: 'POST', body: { values: rows } },
      )
      // `'Tab name'!A12:K13`: the rows landed from 12 on
      return Number(/![A-Z]*(\d+)(?::[A-Z]*\d+)?$/.exec(answer.updates?.updatedRange ?? '')?.[1] ?? 0)
    },

    async deleteRows(tab, rowNumbers) {
      if (rowNumbers.length === 0) return
      const sheetId = (await tabs()).get(tab) ?? (await tabs(true)).get(tab)
      if (sheetId === undefined) throw new Error(`the sheet has no "${tab}" tab`)
      // from the bottom up, so that removing one row doesn't renumber the next
      const requests = [...rowNumbers]
        .sort((a, b) => b - a)
        .map((row) => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: row - 1, endIndex: row } } }))
      await call(`${base}:batchUpdate`, { method: 'POST', body: { requests } })
    },

    async addTab(tab, header) {
      await call(`${base}:batchUpdate`, { method: 'POST', body: { requests: [{ addSheet: { properties: { title: tab } } }] } })
      tabIds = null
      await this.write([{ tab, range: '1:1', values: [header] }])
    },

    async clear(range) {
      await call(`${base}/values/${encodeURIComponent(a1(range.tab, range.range))}:clear`, { method: 'POST', body: {} })
    },
  }
}
