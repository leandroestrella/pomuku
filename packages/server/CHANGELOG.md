# @lndrstrll/pomuku-server

## 0.3.0

## 0.2.2

### Patch Changes

- what someone may not see stays unseen in more places. nothing to do in an app but take the version.

  - server: `/history` and the assistants' `history_list` leave out changes to any table the reader may not read, not only to the allowlist's. `/sync/visit`, open to anyone, no longer says why google refused; the reason goes to the worker's log, and "sync now" still shows it. someone removed from the sheet's users tab has their sign-ins ended for good, as when an admin removes them in the app. a sign-in request over 16 KB is refused (413). every answer says `cache-control: no-store`, unless the app set its own, and `x-content-type-options: nosniff`.
  - data: signing out drops every copy the account left on the device, not only those of pages opened since the page loaded. signing in as someone else without signing out does the same, and a read still on its way when the account changes is not kept. `client.forget(account)` drops one account's copies.
  - auth: a sign-in that ran out while the app was closed takes the account's copies off the device, as signing out does.
  - create-pomuku: a new app's sheet script is pushed with clasp 3.

## 0.2.1

## 0.2.0

### Minor Changes

- b532b82: every app can be used from an ai assistant. `/api/v1/mcp` is an mcp endpoint (the official typescript sdk, stateless, as a worker wants it) with each table's reads and writes as tools, authorised with the app's access tokens: `<table>_list` a page at a time, `<table>_get`, `<table>_create`, `<table>_update`, and `<table>_delete`, which removes nothing without `confirm: true`; plus `history_list`. a read token sees only the reads. writes go through the same code as the rest routes, logged in history under the token's name. `/api/v1/openapi.json` describes the whole api, made from the schema. `GET /<table>?limit=&after=` reads a table a page at a time.

  each access token is now held to 60 requests a minute and 5,000 rows written a day, so that one left running can't spend the free plan's daily allowance; a request over a limit gets a 429 with `retry-after`. the app's `limits` option changes them. the day's count is kept on the token's row, in two new columns: **run `npm run migrations` and apply the migration before deploying this version**, or every request with an access token fails. a new app made with `npm create @lndrstrll/pomuku` has them from its first migration, and its readmes say how to connect an assistant.

- 1b299fe: a pull compares at most 50 rows of a tab per request, set with the app's `syncPullRows`, to stay inside the free plan's 10 ms of cpu: a larger tab is looked at a part per run of the sync, so the sheet's "sync now" takes a few more requests on a large tab. a tab that fits in one part is read as before. measured on two real sheets: 5–9 ms per part, where a whole 380-row tab took 20–23 ms.
- 1b299fe: the sync's validation tab can be named in the schema, `validationTab` (`Validation` when not given), for a sheet that already has a tab of that name for something else. a name that is one of the tabs the sync reads is refused. the sheet's sync menu (`sheet-script/Code.js`) names the tab it was given: push it to the sheets again to see it.

### Patch Changes

- 1b299fe: two rows added at the same moment that mint the same id both get in: the second gets the next free id (`-2`), where it answered a server error. an id given by the caller that is taken stays a 409. a save in the app that takes an id the sheet sync minted during a pull no longer folds the sheet's row into the app's: the sheet's row gets another id at the next pull.
