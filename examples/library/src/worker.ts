import { createApp, type AfterWrite, type AppOptions, type Env } from '@lndrstrll/pomuku-server'
import { schema } from './schema.js'

/** The example app, with the parts a test replaces (the clock, google, what runs after a save) left open. */
export function library(overrides: Partial<AppOptions<typeof schema>> = {}) {
  return createApp({
    name: 'pomuku-example-library',
    version: '0.0.0',
    schema,
    // an endpoint of the app's own, next to the ones its tables get
    routes: (api, { store, allow }) => {
      api.get('/overview', async (c) => {
        allow(c, 'public', 'read')
        const books = await store(c, 'books').list()
        const shelved = books.filter((book) => !book.archived)
        return c.json({ ok: true, books: shelved.length, onLoan: shelved.filter((book) => book.borrowed).length })
      })
    },
    // where the sheet push goes once it exists
    afterWrite: async ({ changes }: AfterWrite<Env>) => {
      console.log(`changed: ${changes.map((change) => `${change.entity}/${change.id}`).join(', ')}`)
    },
    ...overrides,
  })
}

export default library()
