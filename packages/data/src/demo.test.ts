import { expect, it } from 'vitest'
import { createClient, demoFetch, OutdatedDataError } from './index.js'

interface Book {
  id: string
  rev: number
  updatedAt: string
  title: string
  borrowed?: boolean
}

const demo = () =>
  createClient({
    baseUrl: 'https://demo.invalid',
    app: 'demo',
    storage: null,
    fetch: demoFetch({
      tables: { books: [{ id: 'B1', title: 'Emma' }, { title: 'Persuasion' }] },
      routes: { '/overview': (tables) => ({ books: tables.books!.length }) },
      now: () => new Date('2026-10-02T10:00:00Z'),
    }),
  })

it('answers like the backend for a table: read, add, change, refuse an outdated save, remove', async () => {
  const books = demo().table<Book>('books')
  expect((await books.list()).map((book) => [book.id, book.title, book.rev])).toEqual([['B1', 'Emma', 1], ['demo-2', 'Persuasion', 1]])

  const added = await books.create({ title: 'Sanditon' })
  expect(added).toMatchObject({ title: 'Sanditon', rev: 1, updatedAt: '2026-10-02T10:00:00.000Z' })
  const changed = await books.update('B1', { borrowed: true }, 1)
  expect(changed).toMatchObject({ borrowed: true, rev: 2 })
  await expect(books.update('B1', { borrowed: false }, 1)).rejects.toBeInstanceOf(OutdatedDataError)
  await books.remove(added.id)
  expect(await books.get(added.id)).toBeNull()
  expect(books.peek()!.map((book) => book.id)).toEqual(['B1', 'demo-2'])
})

it("answers the app's own endpoints from the tables as they are, and a visit with nothing to do", async () => {
  const client = demo()
  await client.table<Book>('books').create({ title: 'Sanditon' })
  expect(await client.read('overview', '/overview')).toEqual({ books: 3 })
  expect(() => client.visit()).not.toThrow()
  await expect(client.request('GET', '/shelves')).rejects.toMatchObject({ status: 404 })
})

it('keeps each demo to itself', async () => {
  const one = demo()
  await one.table<Book>('books').create({ title: 'Sanditon' })
  expect(await demo().table<Book>('books').list()).toHaveLength(2)
})
