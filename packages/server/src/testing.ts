/**
 * What an app's tests need to run its backend for real: a d1 database from
 * wrangler's local runtime (the same engine cloudflare runs, counting rows the same way) and
 * a stand-in for google that signs id tokens the app will accept.
 */
import type { GoogleClaims, KeyFetcher } from './auth/google.js'
import { googleVerifier } from './auth/google.js'
import { base64url } from './auth/secrets.js'
import { serialOfDay, type Cell } from './sheet/cells.js'
import type { Range, Sheets } from './sheet/google.js'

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

/**
 * A spreadsheet kept in memory that behaves as google's does where the sync
 * can tell: values come back without trailing blanks, a missing tab reads as
 * null, a cell written as null is left as it was, a day typed in becomes a
 * date cell, and every change moves the last-changed time on. `tabs` is the sheet
 * itself; `edit` changes it the way a person would, and `fail` makes the next
 * calls throw, as google does when it's unreachable.
 */
export function memorySheets(initial: Record<string, Cell[][]> = {}) {
  const tabs: Record<string, Cell[][]> = structuredClone(initial)
  const calls: string[] = []
  let clock = 0
  let failing = 0
  const touch = () => void clock++
  const step = (name: string) => {
    calls.push(name)
    if (failing > 0) {
      failing--
      throw new Error('google answered 503: unavailable')
    }
  }
  const column = (letters: string) => [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1

  /** The corners of a range, zero-based, open ends as infinity. */
  function corners(range: string | undefined) {
    const [, c1 = '', r1 = '', c2, r2] = /^([A-Z]*)(\d*)(?::([A-Z]*)(\d*))?$/.exec(range ?? '') ?? []
    const single = c2 === undefined
    return {
      top: r1 ? Number(r1) - 1 : 0,
      left: c1 ? column(c1) : 0,
      bottom: single ? (r1 ? Number(r1) - 1 : Infinity) : r2 ? Number(r2) - 1 : Infinity,
      right: single ? (c1 ? column(c1) : Infinity) : c2 ? column(c2) : Infinity,
    }
  }
  const blank = (cell: Cell) => cell === '' || cell === null || cell === undefined

  const sheets: Sheets = {
    async modifiedTime() {
      step('modifiedTime')
      return new Date(Date.UTC(2026, 0, 1) + clock * 1000).toISOString()
    },
    async read(ranges: Range[]) {
      step('read')
      return ranges.map(({ tab, range }) => {
        const grid = tabs[tab]
        if (!grid) return null
        const { top, left, bottom, right } = corners(range)
        const rows = grid.slice(top, bottom === Infinity ? undefined : bottom + 1).map((row) => {
          const cells = row.slice(left, right === Infinity ? undefined : right + 1)
          while (cells.length && blank(cells[cells.length - 1])) cells.pop()
          return cells
        })
        while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop()
        return structuredClone(rows)
      })
    },
    async write(data) {
      if (data.length === 0) return
      step('write')
      for (const { tab, range, values, typed } of data) {
        const grid = tabs[tab]
        if (!grid) throw new Error(`google answered 400: no tab ${tab}`)
        const { top, left } = corners(range)
        values.forEach((row, r) => {
          while (grid.length <= top + r) grid.push([])
          row.forEach((cell, c) => {
            if (cell === null || cell === undefined) return
            const target = grid[top + r]!
            while (target.length <= left + c) target.push('')
            // typed in, a day becomes a date cell: the sheet's day count
            target[left + c] = typed && typeof cell === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cell) ? serialOfDay(cell) : cell
          })
        })
      }
      touch()
    },
    async append(tab, rows) {
      if (rows.length === 0) return 0
      step('append')
      const first = tabs[tab]!.length + 1
      tabs[tab]!.push(...rows.map((row) => row.map((cell) => cell ?? '')))
      touch()
      return first
    },
    async deleteRows(tab, rowNumbers) {
      if (rowNumbers.length === 0) return
      step('deleteRows')
      for (const row of [...rowNumbers].sort((a, b) => b - a)) tabs[tab]!.splice(row - 1, 1)
      touch()
    },
    async addTab(tab, header) {
      step('addTab')
      tabs[tab] = [[...header]]
      touch()
    },
    async clear({ tab, range }) {
      step('clear')
      const { top, left, bottom, right } = corners(range)
      tabs[tab]?.forEach((row, r) => {
        if (r < top || r > bottom) return
        row.forEach((_, c) => {
          if (c >= left && c <= right) row[c] = ''
        })
      })
      touch()
    },
  }

  return Object.assign(sheets, {
    tabs,
    calls,
    /** Changes the sheet as a person editing it would. */
    edit(change: (tabs: Record<string, Cell[][]>) => void) {
      change(tabs)
      touch()
    },
    /** Makes the next `times` calls fail. */
    fail(times = 1) {
      failing = times
    },
  })
}
