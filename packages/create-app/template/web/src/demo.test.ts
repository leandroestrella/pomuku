/**
 * The web app on sample data, as it runs with no backend address: its tables
 * and the backend's own endpoints answer from the page.
 */
import { createClient } from '@lndrstrll/pomuku-data'
import { expect, it } from 'vitest'
import type { Item } from '../../server/src/schema'
import { demoBackend } from './demo'

const demo = () => createClient({ baseUrl: 'https://demo.invalid', app: 'test', storage: null, fetch: demoBackend() })

it('lists the sample items, and takes a new one and a change', async () => {
  const client = demo()
  const items = client.table<Item>('items')
  expect((await items.list()).map((item) => item.id)).toEqual(['water-plants', 'buy-milk'])

  await items.create({ name: 'call the plumber' })
  await items.update('buy-milk', { done: true }, 1)
  expect(await client.request('GET', '/summary')).toMatchObject({ items: 3, done: 2 })
})
