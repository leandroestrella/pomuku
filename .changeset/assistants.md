---
'@lndrstrll/pomuku-server': minor
'@lndrstrll/create-pomuku': minor
---

every app can be used from an ai assistant. `/api/v1/mcp` is an mcp endpoint (the official typescript sdk, stateless, as a worker wants it) with each table's reads and writes as tools, authorised with the app's access tokens: `<table>_list` a page at a time, `<table>_get`, `<table>_create`, `<table>_update`, and `<table>_delete`, which removes nothing without `confirm: true`; plus `history_list`. a read token sees only the reads. writes go through the same code as the rest routes, logged in history under the token's name. `/api/v1/openapi.json` describes the whole api, made from the schema. `GET /<table>?limit=&after=` reads a table a page at a time.

each access token is now held to 60 requests a minute and 5,000 rows written a day, so that one left running can't spend the free plan's daily allowance; a request over a limit gets a 429 with `retry-after`. the app's `limits` option changes them. the day's count is kept on the token's row, in two new columns: **run `npm run migrations` and apply the migration before deploying this version**, or every request with an access token fails. a new app made with `npm create @lndrstrll/pomuku` has them from its first migration, and its readmes say how to connect an assistant.
