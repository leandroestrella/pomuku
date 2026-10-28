/**
 * What the app shows with no backend address: sample rows, and the answers of
 * the backend's own endpoints worked out from them, all kept in the page.
 */
import { demoFetch } from '@lndrstrll/pomuku-data'
import type { Item } from '../../server/src/schema'

type Sample = Partial<Omit<Item, 'rev' | 'updatedAt'>>

export const sample: { items: Sample[] } = {
  items: [
    { id: 'water-plants', name: 'water the plants', done: true },
    { id: 'buy-milk', name: 'buy milk', note: 'oat, if they have it' },
  ],
}

/** A backend that lives in the page, answering what ../server answers. */
export const demoBackend = () =>
  demoFetch({
    tables: sample,
    routes: {
      '/summary': (tables) => {
        const items = tables.items!.filter((item) => !item.archived)
        return { items: items.length, done: items.filter((item) => item.done).length }
      },
    },
  })
