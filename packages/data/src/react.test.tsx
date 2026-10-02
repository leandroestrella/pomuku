// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import type { Book } from '../../../examples/library/src/schema.js'
import { memoryStorage, testBackend, type TestBackend } from '../../../examples/library/src/testing.js'
import { createClient, type TableClient } from './index.js'
import { usePending, useTable } from './react.js'

let backend: TestBackend
beforeAll(async () => {
  backend = await testBackend()
  await backend.env.DB.prepare("INSERT INTO books (id, title, updated_at) VALUES ('B1', 'Emma', '2026-01-01')").run()
})
afterAll(() => backend.dispose())
afterEach(cleanup)

const client = (storage = memoryStorage()) => createClient({ baseUrl: 'https://api.example', app: 'library', storage, fetch: backend.fetch, retryDelaysMs: [] })

function Books({ table }: { table: TableClient<Book> }) {
  const { rows, loading, error, refresh } = useTable(table)
  return (
    <>
      <p>{rows === null ? 'nothing to show' : rows.map((row) => row.title).join(', ') || 'no books'}</p>
      <p>{loading ? 'loading' : 'settled'}</p>
      {error && <button onClick={refresh}>try again</button>}
    </>
  )
}

it('shows nothing, then the rows, on a first visit', async () => {
  render(<Books table={client().table<Book>('books')} />)
  expect(screen.getByText('nothing to show')).toBeTruthy()
  expect(screen.getByText('loading')).toBeTruthy()
  expect(await screen.findByText('Emma')).toBeTruthy()
  expect(screen.getByText('settled')).toBeTruthy()
})

it("opens on the device's copy at once, then follows the backend and every save", async () => {
  const storage = memoryStorage()
  await client(storage).table<Book>('books').list()
  await backend.env.DB.prepare("INSERT INTO books (id, title, updated_at) VALUES ('B2', 'Persuasion', '2026-01-01')").run()

  const signedIn = client(storage)
  signedIn.signIn({ token: await backend.sessionFor(), account: 'ada' })
  const table = signedIn.table<Book>('books')
  render(<Books table={table} />)
  expect(screen.getByText('Emma')).toBeTruthy()
  expect(await screen.findByText('Emma, Persuasion')).toBeTruthy()

  await act(async () => void (await table.update('B2', { title: 'Persuasion, a novel' })))
  expect(screen.getByText('Emma, Persuasion, a novel')).toBeTruthy()
})

it('keeps showing the copy when the backend cannot be reached, and offers another try', async () => {
  const storage = memoryStorage()
  await client(storage).table<Book>('books').list()
  backend.network.offline = true
  render(<Books table={client(storage).table<Book>('books')} />)
  expect(await screen.findByText('try again')).toBeTruthy()
  expect(screen.getByText(/Emma/)).toBeTruthy()

  backend.network.offline = false
  await act(async () => screen.getByText('try again').click())
  await waitFor(() => expect(screen.queryByText('try again')).toBeNull())
})

it('counts the saves waiting to be sent', async () => {
  const made = client()
  function Count() {
    return <p>{usePending(made).length} waiting</p>
  }
  render(<Count />)
  backend.network.offline = true
  await act(async () => void (await made.table<Book>('books', { offline: true }).create({ title: 'Sanditon' })))
  expect(screen.getByText('1 waiting')).toBeTruthy()
  backend.network.offline = false
  await act(async () => made.flush())
  expect(screen.getByText('0 waiting')).toBeTruthy()
})
