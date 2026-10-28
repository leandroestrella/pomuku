/**
 * The app's backend: a Cloudflare Worker serving a JSON API under `/api/v1`,
 * with a D1 database in the middle and the spreadsheet kept in sync both ways.
 * Sign-in, the allowlist, the history log, the REST routes of every table and
 * the sheet sync all come from pomuku; this file adds only what is the app's
 * own:
 *
 *   GET /summary  signed in — how many items there are, and how many are done
 */
import { createApp, type AppOptions } from '@lndrstrll/pomuku-server'
import { schema } from './schema.js'

/** The app, with the parts a test replaces (the clock, Google, the sheet) left open. */
export function app(overrides: Partial<AppOptions<typeof schema>> = {}) {
  return createApp({
    name: '{{app}}',
    schema,
    routes: (api, { store, allow }) => {
      api.get('/summary', async (c) => {
        allow(c, 'member', 'read')
        const items = (await store(c, 'items').list()).filter((item) => !item.archived)
        return c.json({ ok: true, items: items.length, done: items.filter((item) => item.done).length })
      })
    },
    ...overrides,
  })
}

export default app()
