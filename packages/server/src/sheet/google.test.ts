import { describe, expect, it } from 'vitest'
import { fromBase64url } from '../auth/secrets.js'
import { googleSheets, signAssertion, type AccessToken } from './google.js'

async function account() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64')
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`
  return { account: { client_email: 'sync@project.iam.gserviceaccount.com', private_key: pem }, publicKey: pair.publicKey }
}

/** A google that records what it's asked and answers from a script. */
function fakeGoogle(answers: (url: string, init: RequestInit) => unknown) {
  const asked: { url: string; method: string; body: any; authorization: string | null }[] = []
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    const body = typeof init.body === 'string' && headers.get('content-type') === 'application/json' ? JSON.parse(init.body) : init.body
    asked.push({ url, method: init.method ?? 'GET', body, authorization: headers.get('authorization') })
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: `token-${asked.filter((a) => a.url.includes('oauth2')).length}`, expires_in: 3600 })
    const answer = answers(url, init)
    return answer instanceof Response ? answer : Response.json(answer)
  }) as typeof fetch
  return { asked, fetch: fetcher }
}

it('signs the request for a token as the service account, for the sheets and drive-metadata scopes', async () => {
  const { account: serviceAccount, publicKey } = await account()
  const [header, payload, signature] = (await signAssertion(serviceAccount, 1000)).split('.')
  const claims = JSON.parse(new TextDecoder().decode(fromBase64url(payload!)))
  expect(claims).toEqual({
    iss: 'sync@project.iam.gserviceaccount.com',
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.metadata.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: 1000,
    exp: 4600,
  })
  const genuine = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, fromBase64url(signature!), new TextEncoder().encode(`${header}.${payload}`))
  expect(genuine).toBe(true)
})

describe('googleSheets', () => {
  it('asks for a token once, keeps it, and asks again only when it is about to end', async () => {
    const { account: serviceAccount } = await account()
    let clock = 0
    const kept: AccessToken[] = []
    const google = fakeGoogle(() => ({ modifiedTime: '2026-10-02T10:00:00.000Z' }))
    const sheets = googleSheets({
      spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch, now: () => clock,
      cache: { get: async () => kept.at(-1) ?? null, set: async (token) => void kept.push(token) },
    })
    expect(await sheets.modifiedTime()).toBe('2026-10-02T10:00:00.000Z')
    await sheets.modifiedTime()
    expect(google.asked.map((a) => new URL(a.url).host)).toEqual(['oauth2.googleapis.com', 'www.googleapis.com', 'www.googleapis.com'])
    expect(google.asked[1]).toMatchObject({ url: 'https://www.googleapis.com/drive/v3/files/SHEET?fields=modifiedTime&supportsAllDrives=true', authorization: 'Bearer token-1' })
    expect(kept).toEqual([{ token: 'token-1', expiresAt: 3_600_000 }])

    // another worker starts with nothing in memory, and finds the kept token
    const other = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch, now: () => clock, cache: { get: async () => kept.at(-1) ?? null, set: async () => {} } })
    await other.modifiedTime()
    expect(google.asked.filter((a) => a.url.includes('oauth2'))).toHaveLength(1)

    clock = 3_600_000 - 30_000
    await sheets.modifiedTime()
    expect(google.asked.at(-1)!.authorization).toBe('Bearer token-2')
  })

  it('says so when google refuses the service account', async () => {
    const { account: serviceAccount } = await account()
    const sheets = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: (async () => new Response('invalid_grant', { status: 400 })) as typeof fetch })
    await expect(sheets.modifiedTime()).rejects.toThrow('google refused the service account: 400 invalid_grant')
  })

  it('reads ranges unformatted, and a range with nothing in it as no rows', async () => {
    const { account: serviceAccount } = await account()
    const google = fakeGoogle(() => ({ valueRanges: [{ values: [['ID', 'Title']] }, {}] }))
    const sheets = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch })
    expect(await sheets.read([{ tab: 'Catalog', range: '1:1' }, { tab: "Leandro's", range: 'C:C' }])).toEqual([[['ID', 'Title']], []])
    const url = new URL(google.asked[1]!.url)
    expect(url.pathname).toBe('/v4/spreadsheets/SHEET/values:batchGet')
    expect(url.searchParams.getAll('ranges')).toEqual(["'Catalog'!1:1", "'Leandro''s'!C:C"])
    expect(url.searchParams.get('valueRenderOption')).toBe('UNFORMATTED_VALUE')
    expect(url.searchParams.get('dateTimeRenderOption')).toBe('SERIAL_NUMBER')
  })

  it('reads a tab that does not exist as null, and still reads the others', async () => {
    const { account: serviceAccount } = await account()
    const google = fakeGoogle((url) => {
      if (url.includes('fields=sheets.properties')) return { sheets: [{ properties: { title: 'Catalog', sheetId: 7 } }] }
      if (url.includes('Notes')) return new Response('Unable to parse range', { status: 400 })
      return { valueRanges: [{ values: [['ID']] }] }
    })
    const sheets = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch })
    expect(await sheets.read([{ tab: 'Notes' }, { tab: 'Catalog', range: '1:1' }])).toEqual([null, [['ID']]])
  })

  it('passes on an error that is not about a missing tab', async () => {
    const { account: serviceAccount } = await account()
    const google = fakeGoogle((url) => (url.includes('fields=sheets') ? { sheets: [{ properties: { title: 'Catalog', sheetId: 7 } }] } : new Response('bad', { status: 400 })))
    const sheets = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch })
    await expect(sheets.read([{ tab: 'Catalog' }])).rejects.toThrow('google answered 400: bad')
    const down = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: fakeGoogle(() => new Response('down', { status: 503 })).fetch })
    await expect(down.read([{ tab: 'Catalog' }])).rejects.toThrow('google answered 503: down')
  })

  it('writes cells as they are, never as if typed', async () => {
    const { account: serviceAccount } = await account()
    const google = fakeGoogle((url) => (url.includes(':append') ? { updates: { updatedRange: "'Leandro''s books'!A12:B13" } } : {}))
    const sheets = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch })
    await sheets.write([{ tab: 'Catalog', range: 'C5', values: [['=SUM(A1)']] }])
    await sheets.write([])
    // says where the rows landed, and leaves a null cell out of what it sends
    expect(await sheets.append('Catalog', [['B2', 'Emma', null]])).toBe(12)
    expect(await sheets.append('Catalog', [])).toBe(0)
    await sheets.clear({ tab: 'Validation', range: 'A2:F' })
    expect(google.asked.slice(1).map((a) => [a.method, a.url.replace('https://sheets.googleapis.com/v4/spreadsheets/SHEET', ''), a.body])).toEqual([
      ['POST', '/values:batchUpdate', { valueInputOption: 'RAW', data: [{ range: "'Catalog'!C5", values: [['=SUM(A1)']] }] }],
      ['POST', "/values/'Catalog':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS", { values: [['B2', 'Emma', null]] }],
      ['POST', "/values/'Validation'!A2%3AF:clear", {}],
    ])
  })

  it('enters as typed only what it is told to, apart from the rest', async () => {
    const { account: serviceAccount } = await account()
    const google = fakeGoogle(() => ({}))
    const sheets = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch })
    await sheets.write([
      { tab: 'Catalog', range: 'C5', values: [['=SUM(A1)']] },
      { tab: 'Catalog', range: 'I5', values: [['2026-10-02']], typed: true },
    ])
    expect(google.asked.slice(1).map((a) => a.body)).toEqual([
      { valueInputOption: 'RAW', data: [{ range: "'Catalog'!C5", values: [['=SUM(A1)']] }] },
      { valueInputOption: 'USER_ENTERED', data: [{ range: "'Catalog'!I5", values: [['2026-10-02']] }] },
    ])
  })

  it('deletes rows from the bottom up, by the tab\'s own id, and adds a tab with its header', async () => {
    const { account: serviceAccount } = await account()
    const google = fakeGoogle((url) => (url.includes('fields=sheets') ? { sheets: [{ properties: { title: 'Catalog', sheetId: 7 } }] } : {}))
    const sheets = googleSheets({ spreadsheetId: 'SHEET', account: serviceAccount, fetch: google.fetch })
    await sheets.deleteRows('Catalog', [3, 9, 5])
    const range = (row: number) => ({ deleteDimension: { range: { sheetId: 7, dimension: 'ROWS', startIndex: row - 1, endIndex: row } } })
    expect(google.asked.at(-1)!.body).toEqual({ requests: [range(9), range(5), range(3)] })
    await expect(sheets.deleteRows('Nowhere', [2])).rejects.toThrow('the sheet has no "Nowhere" tab')

    await sheets.addTab('Notes', ['ID', 'Book', 'Note'])
    expect(google.asked.slice(-2).map((a) => a.body)).toEqual([
      { requests: [{ addSheet: { properties: { title: 'Notes' } } }] },
      { valueInputOption: 'RAW', data: [{ range: "'Notes'!1:1", values: [['ID', 'Book', 'Note']] }] },
    ])
  })
})
