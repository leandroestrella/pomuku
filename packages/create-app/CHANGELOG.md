# @lndrstrll/create-pomuku

## 0.3.0

### Minor Changes

- 7c3143c: the built page carries a content security policy: scripts come only from the app and google's sign-in, and the page talks only to its backend. `pomukuVite` adds it by itself; an app that loads anything else (images from other sites, another api, webassembly) names it in `pomukuVite({ csp: { … } })`, or the browser refuses it. an app with its own vite config adds `contentSecurityPolicy({ … })` from `@lndrstrll/pomuku-config/csp`

### Patch Changes

- d57ca7f: a new app's readme points to the "deploy your own" guide, and says that a blank spreadsheet is enough: the app makes its own tabs
  - @lndrstrll/pomuku-server@0.3.0

## 0.2.2

### Patch Changes

- what someone may not see stays unseen in more places. nothing to do in an app but take the version.

  - server: `/history` and the assistants' `history_list` leave out changes to any table the reader may not read, not only to the allowlist's. `/sync/visit`, open to anyone, no longer says why google refused; the reason goes to the worker's log, and "sync now" still shows it. someone removed from the sheet's users tab has their sign-ins ended for good, as when an admin removes them in the app. a sign-in request over 16 KB is refused (413). every answer says `cache-control: no-store`, unless the app set its own, and `x-content-type-options: nosniff`.
  - data: signing out drops every copy the account left on the device, not only those of pages opened since the page loaded. signing in as someone else without signing out does the same, and a read still on its way when the account changes is not kept. `client.forget(account)` drops one account's copies.
  - auth: a sign-in that ran out while the app was closed takes the account's copies off the device, as signing out does.
  - create-pomuku: a new app's sheet script is pushed with clasp 3.

- Updated dependencies
  - @lndrstrll/pomuku-server@0.2.2

## 0.2.1

### Patch Changes

- 4f813e3: a new app's web part builds again from a fresh install: it names `i18next` 26 itself, the version pomuku's i18n package uses. react-i18next takes any later one, so npm had started to install 27 next to it, and the two didn't match in type. an app made with 0.2.0 needs the same line, `"i18next": "^26.3.6"`, in `web/package.json`.
  - @lndrstrll/pomuku-server@0.2.1

## 0.2.0

### Minor Changes

- b532b82: every app can be used from an ai assistant. `/api/v1/mcp` is an mcp endpoint (the official typescript sdk, stateless, as a worker wants it) with each table's reads and writes as tools, authorised with the app's access tokens: `<table>_list` a page at a time, `<table>_get`, `<table>_create`, `<table>_update`, and `<table>_delete`, which removes nothing without `confirm: true`; plus `history_list`. a read token sees only the reads. writes go through the same code as the rest routes, logged in history under the token's name. `/api/v1/openapi.json` describes the whole api, made from the schema. `GET /<table>?limit=&after=` reads a table a page at a time.

  each access token is now held to 60 requests a minute and 5,000 rows written a day, so that one left running can't spend the free plan's daily allowance; a request over a limit gets a 429 with `retry-after`. the app's `limits` option changes them. the day's count is kept on the token's row, in two new columns: **run `npm run migrations` and apply the migration before deploying this version**, or every request with an access token fails. a new app made with `npm create @lndrstrll/pomuku` has them from its first migration, and its readmes say how to connect an assistant.

- 133e16a: a new package: `npm create @lndrstrll/pomuku <folder>` starts a new app on pomuku, working from the first commit. it makes the app's backend (a schema, its worker, d1 migrations, tests on a local d1 and a sheet kept in memory, wrangler settings with every id left blank), a web app on the ui, auth, data and i18n packages that runs on sample data until it's given a backend, the sheet's sync script, and readmes in english, italiano and español. the settings of a dev and a production instance, each with its own worker, database and sync secret, are written to files git ignores.

### Patch Changes

- Updated dependencies [b532b82]
- Updated dependencies [1b299fe]
- Updated dependencies [1b299fe]
- Updated dependencies [1b299fe]
  - @lndrstrll/pomuku-server@0.2.0
