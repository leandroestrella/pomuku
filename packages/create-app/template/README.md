🇬🇧 English · 🇮🇹 [Italiano](README.it.md) · 🇪🇸 [Español](README.es.md)

# {{app}}

A small web app built on [pomuku](https://github.com/leandroestrella/pomuku):
sign-in with Google, a fast database of its own, and a Google Sheet you own kept
in sync with it both ways.

```
server/        the backend: a Cloudflare Worker with a D1 database
  src/schema.ts    the data model; each table mirrors a tab of the sheet
  src/worker.ts    the app: pomuku's routes plus the app's own
  src/testing.ts   the backend as tests run it
  migrations/      the database's tables, generated from the schema
web/           the web app: Vite and React, on pomuku's ui, auth, data and i18n packages
apps-script/   the sheet's script: its Sync menu, pushed with clasp
```

## Try it

You need Node 22.18 or later.

```bash
cd server && npm install && npm test
cd ../web && npm install && npm run dev
```

With no backend address the web app runs on sample data, kept in the page: no
Cloudflare, no Google, nothing saved. Install `server/` before `web/`: the web
app takes its row types and its form validation from `server/src/schema.ts`.

## Two instances: dev and production

Like every app on pomuku, this one runs twice: a **dev** instance on a copy of
the sheet, which development and tests can break, and the **production** one on
the real sheet. Each has its own worker, database, sheet and secret. Their real
settings live in files git ignores, which were made with the app:

| | dev | production |
| --- | --- | --- |
| worker and database | `{{app}}-dev` | `{{app}}` |
| worker settings | `server/wrangler.dev.local.jsonc` | `server/wrangler.local.jsonc` |
| sync secret | `server/.dev.vars` | `server/.prod.vars` |
| web app settings | `web/.env.development.local` | `web/.env.production.local` |
| sheet script project | `apps-script/.clasp.json` | `apps-script/.clasp.prod.json` |

`server/wrangler.jsonc` stays committed with every value blank: it's what a
clone copies from, and what the tests and `npm run build` read.

The steps below are for someone who has done this before. pomuku's
[deploy your own](https://github.com/leandroestrella/pomuku/blob/master/docs/deploy-your-own.md)
guide goes through every page and click, for one instance, and says what to check
after each step.

### 1. Cloudflare

You need a Cloudflare account; the free plan is enough.

```bash
cd server
npx wrangler login
npx wrangler d1 create {{app}}-dev     # prints a database_id for wrangler.dev.local.jsonc
npx wrangler d1 create {{app}}         # and one for wrangler.local.jsonc
```

### 2. Google sign-in

In [Google Cloud](https://console.cloud.google.com/apis/credentials), an
**OAuth client ID** of type *web application*, with the web app's origins as
its authorised JavaScript origins (`http://localhost:5173` for dev, the live
site's address for production). Its client ID is public: it goes in both the
worker's settings and the web app's.

### 3. The settings

In each `wrangler.*local.jsonc`:

| Setting | Value |
| --- | --- |
| `database_id` | from `d1 create` |
| `GOOGLE_CLIENT_ID` | the OAuth client ID |
| `ALLOWED_ORIGINS` | the web app's origins, comma-separated: `http://localhost:5173` for dev, the live site's for production |
| `ADMIN_EMAILS` | your own email: an admin even with an empty `Users` tab |
| `SHEET_ID` | the instance's spreadsheet ID, from its address |

Copy `web/.env.example` to `web/.env.development.local` and to
`web/.env.production.local`, with each instance's worker address and the
client ID. `npm run dev` reads the first, `npm run build` the second.

### 4. Deploy

```bash
npm run migrate:dev && npm run deploy:dev    # the dev instance
npm run migrate && npm run deploy            # the production one
```

Each deploy prints the worker's address. Then build the web app with
`cd ../web && npm run build` and put `web/dist/` on any static host.

### 5. The sheet

Make two spreadsheets, a dev copy and the real one, each with an `Items` tab
(headers `ID`, `Name`, `Note`, `Done`, `Archived`) and a `Users` tab (`Email`,
`Name`, `Language`, `Role`); in a blank one the app makes them itself, `Users`
with your first sign-in and `Items` with the first item saved. Columns are found by header, so they can be in any
order, and other columns can sit next to them. Then, for each:

1. **A service account.** In Google Cloud, a project with the **Google Sheets
   API** and the **Google Drive API** enabled, and a service account with a
   JSON key. One account can serve both sheets.
2. **Share the spreadsheet** with the service account's email, as an **editor**.
3. **The worker's secrets:**

   ```bash
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT -c wrangler.dev.local.jsonc   # paste the key file's whole JSON
   npx wrangler secret put SYNC_SECRET -c wrangler.dev.local.jsonc              # the one in .dev.vars
   ```

   and the same with `-c wrangler.local.jsonc` and `.prod.vars` for production.
4. **The sheet's script.** Copy `apps-script/.clasp.example.json` to
   `apps-script/.clasp.json` with the dev sheet's Apps Script project ID
   (Extensions → Apps Script → Project settings), and to `.clasp.prod.json`
   with the real one's. `cd apps-script && npm install && npm run login`, then
   `npm run push` (dev) and `npm run push:prod`. In each project, set two script
   properties (Project settings → Script properties): `SYNC_URL`
   (`https://<the worker's address>/api/v1/sync`) and `SYNC_SECRET`. Reload the
   sheet: a **Sync** menu appears.
5. **Sync → Sync now.** With rows already in the sheet this is the first
   import; a row without an `ID` gets one, written back.

From then on a save in the app reaches the sheet a few seconds later, and an
edit in the sheet reaches the app on the next "Sync now" or when someone next
opens it. A value the app can't take is listed on a `Validation` tab until it's
fixed. pomuku's [server readme](https://github.com/leandroestrella/pomuku/tree/master/packages/server#the-sheet)
has the sync's rules.

## Making it your own

- **The data:** change `server/src/schema.ts`, then `npm run migrations` in
  `server/` writes the next migration; `npm run migrate:dev` and
  `npm run migrate` apply it. Migrations only add: a column the schema no longer
  has stays in the database.
- **The app's own endpoints:** in `server/src/worker.ts`, next to `/summary`.
- **The pages:** `web/src/App.tsx`; the words, in English, Italiano and
  Español, in `web/src/strings.ts`; the colours in `web/src/index.css`; the
  mascot in `web/public/mascot.svg`.
- **What the page loads from elsewhere:** the built page carries a content
  security policy, so the browser refuses any script, image or request that
  isn't the app's own, its backend's or Google sign-in's. Something new is let
  in from `web/vite.config.ts`: `pomukuVite({ root: import.meta.dirname, csp:
  { img: ['https:'], connect: ['https://api.example.com'] } })`. `npm run dev`
  has no policy: check with `npm run build` and `npm run preview`.

## Commands

```bash
# in server/
npm run dev            # the worker on localhost:8787, on a local database (run `npm run migrate:local` first)
npm test               # the whole backend on a local D1, against a spreadsheet kept in memory
npm run typecheck
npm run build          # bundles the worker without deploying it
npm run migrations     # after changing src/schema.ts: writes the next migration file
npm run migrate:dev    # applies migrations to the dev database; `migrate` for production
npm run deploy:dev     # deploys the dev worker; `deploy` for production

# in web/
npm run dev            # on .env.development.local's backend, or on sample data
npm test
npm run build          # with .env.production.local's backend, into dist/
```

## Keeping up with pomuku

The app depends on pomuku's packages from npm. To move to a new version, read
their changelog, then `npm install @lndrstrll/pomuku-server@<version>` in
`server/` and the same for the `@lndrstrll/pomuku-*` packages in `web/`, and run
the tests. A change to the sheet script is copied from
`server/node_modules/@lndrstrll/pomuku-server/sheet-script/Code.js` into
`apps-script/sync.js` (below its first comment) and pushed again.

## Using the app from an assistant

The worker has an MCP endpoint, for an assistant to read and change the app's
data with tools, at `https://<the worker's address>/api/v1/mcp`. An admin
makes it an access token (`POST /api/v1/tokens`, with a name and a `read` or
`write` scope), and the assistant sends it with every request. For Claude
Code:

```sh
claude mcp add --transport http {{app}} https://<the worker's address>/api/v1/mcp --header "Authorization: Bearer pmt_…"
```

Every change it makes is in the history under the token's name, removing a row
asks for confirmation, and each token is held to 60 requests a minute and
5,000 rows written a day. `https://<the worker's address>/api/v1/openapi.json`
describes the whole api for any other tool. The server package's README has
the details.
