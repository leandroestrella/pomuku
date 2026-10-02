# @lndrstrll/pomuku-server

pomuku's backend core: the part every app's backend is built from. an app declares its schema and gets a [hono](https://hono.dev) app with sign-in, access tokens, a users allowlist, a history log and rest routes for every table. it runs on cloudflare workers with a d1 database; the database sits behind a small adapter, so the same app runs on node with sqlite.

the sheet sync, the api description and the mcp endpoint build on this and aren't here yet.

## an app in two files

```ts
// schema.ts — also imported by the web app, for its row types and form validation
import { defineSchema, integer, list, table, text, threeOf, type RowOf } from '@lndrstrll/pomuku-server/schema'

const books = table({
  tab: 'Catalog',                       // the sheet tab this table mirrors
  columns: {
    title: text('Title', { required: true }),   // 'Title' is the sheet's header
    author: text('Author'),
    year: integer('Year'),
    languages: list('Language', { oneOf: ['English', 'Italian', 'Spanish'] }),
  },
  id: ({ row }) => `${threeOf(row.author ?? '')}-${threeOf(row.title)}`,  // minted once, never changed
  label: (row) => row.title,            // what the history log calls a row
  read: 'public',                       // public | member | admin
  write: 'member',                      // member | admin
})

export const schema = defineSchema({ tables: { books } })
export type Book = RowOf<typeof books>
```

```ts
// worker.ts
import { createApp } from '@lndrstrll/pomuku-server'
import { schema } from './schema.js'

export default createApp({
  name: 'library',
  schema,
  // the app's own endpoints, next to the ones its tables get
  routes: (api, { store, allow }) => {
    api.get('/overview', async (c) => {
      allow(c, 'public', 'read')
      return c.json({ ok: true, books: (await store(c, 'books').list()).length })
    })
  },
  // runs once the answer has gone out, after any request that changed rows
  afterWrite: async ({ changes }) => {},
})
```

[examples/library](../../examples/library) is this app in full, with its tests.

## what the app answers

everything is under `/api/v1`, answers json shaped `{ ok: true, … }` or `{ ok: false, error, details? }`, and uses real status codes: 400 a body that isn't json, 401 not signed in, 403 not allowed, 404 no such row, 409 an outdated save, 422 a row that doesn't validate.

| route | who | what |
| --- | --- | --- |
| `GET /health` | anyone | the app's name and version; doesn't touch the database |
| `POST /session` | anyone | `{ credential }`, a google id token → `{ token, expiresAt, user }` |
| `GET /session` | signed in | who the token belongs to |
| `DELETE /session` | a person | signs out |
| `GET /<table>` | the table's `read` | every row |
| `GET /<table>/:id` | the table's `read` | one row |
| `POST /<table>` | the table's `write` | adds a row; the id is minted |
| `PATCH /<table>/:id` | the table's `write` | changes the fields sent; with `rev`, refused if the row was saved since |
| `DELETE /<table>/:id` | the table's `write` | removes the row; `?rev=` as above |
| `GET /history` | members | the log, newest first; `?limit=` and `?before=<seq>` |
| `GET` `POST /users`, `PATCH` `DELETE /users/:email` | admins | the allowlist |
| `GET` `POST /tokens`, `DELETE /tokens/:id` | admins | access tokens for machines |

a row comes back with its fields plus `id`, `rev` (how many times it's been saved) and `updatedAt`.

## signing in

the web app is served from another origin, so nothing uses cookies: every request carries `authorization: bearer <token>`.

- **people** sign in with google. the browser sends google's id token once; its signature is checked here against google's published keys, which are fetched rarely and kept. the email has to be on the users table. the answer is a session token (`pms_…`, 30 days), and the email itself never goes back to the browser.
- **machines** use access tokens (`pmt_…`) that an admin makes, with a name and a `read` or `write` scope. the token is shown once; only its hash is kept. revoking one stops it at once. a token can read and write tables open to members, never what's kept for admins.
- **admins** are users whose role is `admin`, plus the emails in `ADMIN_EMAILS`, who get in even with an empty users table. that's how the first person signs in.

## every write

a write is one transaction of three statements: the row, a history entry (who, what, which row, a `field: before → after` diff in plain text) and an outbox entry for the sheet push. a save that changes nothing writes nothing. a save made from an outdated copy is refused with 409 and the current row.

## the database

`migrate(database, schema)` creates what the schema needs and is safe to run again; tests and a node host use it. for d1, `pomuku-migrations --schema src/schema.ts` writes the next numbered `.sql` file into `migrations/` for `wrangler d1 migrations apply`.

migrations only add. a table or column the schema no longer has is left in place and reported, never dropped.

## settings

| name | what |
| --- | --- |
| `DB` | the d1 binding |
| `GOOGLE_CLIENT_ID` | the google sign-in client id the web app uses |
| `ALLOWED_ORIGINS` | the web app's origins, comma-separated |
| `ADMIN_EMAILS` | emails that are always admins, comma-separated |

## what it costs on the free plan

d1 counts rows read and written, and caps both by the day. measured by the example app's tests, which fail if an endpoint starts costing more:

| request | rows read | rows written |
| --- | --- | --- |
| health | 0 | 0 |
| a public read of one row | 1 | 0 |
| a public read of a table | one per row | 0 |
| any signed-in request | 2 more (the session and its user) | 0 |
| sign in | 4 | 3 |
| add a row | 2 | 4 |
| change a row | 4 | 3 |
| remove a row | 4 | 3 |

every answer that used the database says what it cost in its `server-timing` header.

the plan also allows 10 ms of cpu per request. measured on 2 october 2026 on the deployed example app, from cloudflare's own logs, with 1000 books in the table (median and highest of 4 to 8 requests each):

| request | cpu, median | cpu, highest |
| --- | --- | --- |
| health | 0 ms | 0 ms |
| a sign-in's check (google's keys imported, the signature checked) | 0 ms | 1 ms |
| one row | 1 ms | 1 ms |
| a signed-in read of a small table | 1 ms | 2 ms |
| add, change or remove a row | 1–2 ms | 4 ms |
| the history log, 100 entries | 2 ms | 2 ms |
| a whole table of 1000 rows | 4 ms | 5 ms |
| 1000 rows read and counted by an endpoint of the app's own | 3 ms | 8 ms |

a whole-table read is the one that grows with the app's data: about 4 ms per 1000 rows of 8 columns, so a table several times that size, or much wider, needs measuring before it's read in one request. [examples/library/scripts/cpu.mjs](../../examples/library/scripts/cpu.mjs) repeats the measurement.

## testing an app

`@lndrstrll/pomuku-server/testing` has what an app's tests need to run its backend for real: `testD1()`, an in-memory d1 database from wrangler's local runtime, and `testGoogle()`, a pretend google whose id tokens the app accepts.
