/**
 * The backend end to end: sign-in, the items' routes, the app's own endpoint,
 * and the sheet kept in sync both ways.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ADMIN, testBackend } from './testing.js'

let backend: Awaited<ReturnType<typeof testBackend>>
let admin: string

beforeAll(async () => {
  backend = await testBackend({
    Items: [
      ['ID', 'Name', 'Note', 'Done', 'Archived'],
      ['water-plants', 'water the plants', '', true, ''],
    ],
    Users: [['Email', 'Name', 'Language', 'Role']],
  })
  admin = await backend.signIn(ADMIN)
})
afterAll(() => backend.dispose())

describe('sign-in', () => {
  it('lets in an admin named in the settings, and nobody who is not on the allowlist', async () => {
    expect((await backend.call('GET', '/session', { token: admin })).json.user).toMatchObject({ role: 'admin' })
    const stranger = await backend.call('POST', '/session', { body: { credential: await backend.google.sign({ email: 'eve@example.com' }) } })
    expect(stranger.status).toBe(403)
    expect((await backend.call('GET', '/items')).status).toBe(401)
  })
})

describe('the sheet', () => {
  it('brings in the rows already in the sheet on the first "Sync now"', async () => {
    await backend.syncNow()
    const { json } = await backend.call('GET', '/items', { token: admin })
    expect(json.rows).toMatchObject([{ id: 'water-plants', name: 'water the plants', done: true }])
  })

  it('writes a row added in the app to the sheet, with the id the app minted', async () => {
    const created = await backend.call('POST', '/items', { token: admin, body: { name: 'Buy milk' } })
    expect(created.status).toBe(201)
    expect(created.json.row).toMatchObject({ id: 'buy-milk', name: 'Buy milk', rev: 1 })
    await backend.settle()
    expect(backend.sheet.tabs.Items).toContainEqual(expect.arrayContaining(['buy-milk', 'Buy milk']))
  })

  it('takes an edit made in the sheet on the next sync', async () => {
    backend.sheet.edit((tabs) => void (tabs.Items!.find((cells) => cells[0] === 'buy-milk')![3] = true))
    await backend.syncNow()
    expect((await backend.call('GET', '/items/buy-milk', { token: admin })).json.row).toMatchObject({ done: true })
  })
})

describe('the summary', () => {
  it('counts the items and the ones done', async () => {
    const { json } = await backend.call('GET', '/summary', { token: admin })
    expect(json).toEqual({ ok: true, items: 2, done: 2 })
  })
})

describe('a blank spreadsheet', () => {
  it('gets its tabs from the app: Users with the first sign-in, Items with the first row', async () => {
    const blank = await testBackend({ Sheet1: [] })
    try {
      const token = await blank.signIn(ADMIN)
      await blank.syncNow()
      expect(blank.sheet.tabs.Users).toMatchObject([['Email', 'Name', 'Language', 'Role'], [ADMIN, 'ada', '', 'admin']])
      await blank.call('POST', '/items', { token, body: { name: 'Buy milk' } })
      await blank.settle()
      expect(blank.sheet.tabs.Items).toMatchObject([['ID', 'Name', 'Note', 'Done', 'Archived'], expect.arrayContaining(['buy-milk', 'Buy milk'])])
      // nothing to complain about: no Validation tab
      expect(Object.keys(blank.sheet.tabs).sort()).toEqual(['Items', 'Sheet1', 'Users'])
    } finally {
      await blank.dispose()
    }
  })
})
