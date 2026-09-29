# architecture

what pomuku is made of, and why. this is a record of decisions taken before any code was written; each section says what's settled and what's still open. the first step, checking that the host can run it, hasn't happened yet.

## why pomuku exists

cibetti, georgie, linkulino and flax were each built the same way: a react app served as static files from shared hosting, talking to a google apps script web app bound to a google sheet. the sheet was the whole database, on purpose: the data stays readable and editable in the sheet if an app ever stops working, and bulk changes can be made there directly.

two things went wrong.

**apps script is slow, and unpredictably so.** the health endpoint, which doesn't even open the spreadsheet, was timed across all four apps with simultaneous requests:

| date (2026) | flax | linkulino | georgie | cibetti |
| --- | --- | --- | --- | --- |
| 17 sep | 1–2 s | 1–2 s | 1–2 s, 8 s twice | 1.5–60 s; about 1 in 3 requests ended in google's "page not found" after 10–60 s |
| 22 sep | 1.0–1.6 s | 1.4 s, once 12.9 s | 1.0–1.6 s | 3.4–16 s; three "page not found" in a row after 20–33 s |
| 24 sep | 1.0–1.6 s, once 4.5 s | 1.0–1.6 s | 1.0–1.6 s | 1.2–2.3 s, once 8.9 s; a real read (59 KB) took 3.2–14.2 s |
| 29 sep | 1.4–1.6 s | 1.5–2.7 s | 8–26 s | 1.8–29 s; a real read took 4.8 s, 57 s, and once "page not found" after 24 s |

the same static page on the same host answers in 0.18 s. throwaway one-line scripts with no code of ours showed the same slow and failing pattern, and a second deployment of the same script was just as slow. so the problem is on google's side, varies per script over time, and can't be fixed from our code. caching on the device and retrying a stalled read (both shipped in cibetti) hide some of it, but the first load and every save still wait on apps script. and even the good case, 1.5 s for a request that does nothing, is roughly ten times what a small database behind a normal server answers in.

**four copies of the same code drift apart.** all four apps use the same stack (react, vite, tailwind, shadcn and radix, i18next in three languages, google sign-in, apps script, ftps deploys), copied from one to the next. by late september 2026 the sign-in provider existed in four different versions (245, 258, 323 and 394 lines), the token helper in only two apps, the loading components in three or four copies, and only cibetti had the device cache and read retries. every fix had to be made up to four times, and usually wasn't.

## the shape

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart LR
    U[person] -->|browser| WEB[app's web build<br/>static files]
    WEB -->|/api/v1| API[app's backend<br/>hono on node]
    AI[assistant or<br/>other tool] -->|mcp or rest,<br/>access token| API
    API --> DB[(sqlite)]
    API -->|outbox, every minute| SYNC[sheet sync]
    SYNC <-->|sheets api,<br/>service account| SHEET[(google sheet)]
    ME[you, in the sheet] -->|bulk edits| SHEET
    SHEET -.->|"sync now" menu| API
```

each app is its own service: its own backend, database, sheet, secrets and deploy, all built from pomuku's shared packages.

## data: a database in the middle, the sheet kept in sync

the app reads and writes only its own database. the sheet stays a complete, editable copy, synced on a cadence in both directions.

**app → sheet (push).** a write goes into the database and into an outbox table in the same transaction, and the person gets their answer straight away. the outbox is pushed to the sheet in one batched sheets api call: right away if the process is still alive, otherwise by a cron call every minute. in the worst case the sheet is about a minute behind.

**sheet → app (pull).** every few minutes, one call reads every tab. each row is compared with the snapshot taken at the last sync, so it's clear which side changed what (a three-way merge):

- a field changed only in the sheet: applied to the database
- the same field changed on both sides: the app's value wins, and the sheet's value is written to history so nothing is lost silently
- a row deleted in the sheet: archived, not destroyed
- a new row without an id: gets an id minted and written back to the sheet
- a value that doesn't validate: skipped and listed on the sheet's validation tab

the sheet's header names are the contract, as they already are today: columns can be reordered freely, but renaming a header breaks the mapping until the schema is updated.

**sync now.** a tiny script bound to the sheet adds a menu to run a pull immediately after a bulk edit, calling the backend's sync endpoint with a shared secret. an on-edit trigger can nudge it automatically. apps script's slowness doesn't matter here: nobody is waiting on it.

**first import.** moving an app onto pomuku starts by building its database from the existing sheet.

**if pomuku stops working,** the sheet is at most a minute behind, the daily sheet backups keep running, and the database is a single sqlite file that can be copied anywhere.

## backend: javascript on the host

decided: [hono](https://hono.dev) on node, run by cpanel's "setup node.js app" on the shared host the apps already use. still to check on the real host: that node 24 is offered, that `node:sqlite` works there, cron every minute, memory and process limits, and how long a cold start takes.

- **why javascript:** the apps' backend logic is already javascript, kept in pure functions with unit tests, so most of it moves over instead of being rewritten. types, validation and the data model are shared between the web app and the backend, and everything ships through one package registry.
- **database:** node's built-in `node:sqlite` (no flag since node 22.13, a release candidate in node 24; nothing to compile), one file per app outside the public web folder. it sits behind a small adapter, so `better-sqlite3`, mysql or cloudflare d1 can replace it.
- **deploy:** the backend is bundled into a single file with no `node_modules`, uploaded over the same ftps deploy the apps already use, and restarted by touching `tmp/restart.txt`. the app is mounted under `/api` on its own subdomain; apache keeps serving the static web build, so the web app and api share an origin and need no cors.
- **idle stops:** cpanel's node apps run under passenger, which starts the app on the first request and stops it when idle, so the first request after a quiet spell pays a start-up of roughly a second or two. the sync cron calls the app every minute anyway, which should keep it warm; the host check will measure both.
- **background work belongs to cron,** not to the request: passenger may pause a process between requests, so anything that must happen (pushing the outbox, pulling the sheet) is also done by the per-minute cron call.
- **portability:** hono runs unchanged on node, cloudflare workers, bun and deno, so a self-hoster, or pomuku itself later, can run on a vps, docker or workers with no rewrite.

alternatives considered:

| option | why not (for now) |
| --- | --- |
| keep apps script and cache harder | the first load and every save still wait on apps script |
| a server calling the sheets api directly, with no database | reliable, but 0.3–1 s per call, a quota of 60 reads per minute per user, and google plans to charge for over-quota use |
| php on the same host | the logic would be rewritten in php, and the project would live in two languages for good; fine on shared hosting otherwise |
| cloudflare workers and d1 | fast and free, but a new vendor, custom domains need the dns moved, and d1's free tier stops answering until midnight utc once a daily cap is hit |
| supabase | the free tier pauses a project after 7 days without use, a bad fit for household apps that sit idle |
| firebase | syncing to the sheet needs cloud functions, which need a paid plan |

## sign-in and access

- google sign-in, with the id token verified locally against google's published keys (cached), instead of a round trip to google's tokeninfo on every request
- an allowlist of people per app, as the users tab does today
- access tokens for machines: per app, read or write, named, revocable
- every write is recorded in history with the person or token that made it
- new sign-in methods (passkeys, an emailed link) are added once, in pomuku, and reach every app on its next update

## api and mcp

- versioned rest routes (`/api/v1/…`) with real http status codes, which apps script can't return
- an openapi description generated from each app's schema and routes
- an mcp endpoint per app, built with the official typescript sdk, exposing its reads and writes as tools and authorised with the app's access tokens; oauth later if clients need it
- writes made by a token are logged under the token's name; deletes ask for confirmation; each token is rate-limited

## each app is its own service

an app is one service: one backend, one database, one sheet, one deploy. its sign-in, sync and api come from pomuku as shared code, not as separate running services. splitting further (a sign-in service, a sync service, an image service) would add a network hop to every request, which is exactly the latency pomuku exists to remove, plus more deploys and more ways to fail. writing a feature once is achieved by sharing code; separating apps is achieved by separate services.

## repos: one for pomuku, one per app

every repo is public, so anyone can clone one app and run their own copy.

**pomuku** (this repo) publishes packages to npm:

| package | what it holds |
| --- | --- |
| ui | shadcn components, theme tokens (each app overrides colours, font, mascot), loading, busy and retry states, layout shell |
| auth | sign-in on the web: provider, remembered account, sign-in wall |
| data | api client: device copies, background refresh, read retries, outdated-data refusal, offline save queue |
| i18n | setup and shared strings in english, italiano and español |
| server | the backend core: hono app factory, database adapter, sign-in, access tokens, history, sheet sync, images, backups, openapi, mcp |
| config | shared tsconfig, lint, test and build presets |
| create-app | the template a new app starts from |

it also holds an example app that the packages are tested against.

**an app's repo** holds only what makes it itself: its schema (tables, sheet tabs, columns, ids, validation), its own endpoints, its pages, theme, mascot and words, its deploy settings with every value left blank, and a "deploy your own" readme.

**keeping them from drifting apart:**

- packages are versioned with changesets; a breaking change is a new major version, and an app moves to it when it's ready
- renovate opens an update in every app repo when pomuku publishes, and merges it when the app's tests pass, so a shared fix reaches every active app without manual work
- an archived app simply stays on its last version and keeps working
- for local work, all repos are checked out side by side and linked through an uncommitted pnpm workspace, so a change in pomuku shows up in the apps before anything is published

why not one repo for everything: a stranger who wants their own cibetti should be able to clone cibetti alone, and an app should be archivable without touching the others. the cost, publishing and updating across repos, is paid by automation instead of by hand.

## order of work

1. check the host can run it (a throwaway node app on cpanel, measured: [spikes/host-check](../spikes/host-check/))
2. the server core, the sheet sync and the web packages, tested against the example app
3. georgie first: the simplest schema, already public, and slow today. run both backends side by side and compare before switching; keep apps script as a fallback for a while
4. then linkulino, cibetti and flax. cibetti and flax have always been private, so each gets a secret scan of its full history before going public
5. the new-app template and the "deploy your own" guide

## still open

- the npm scope the packages are published under
- whether mcp clients will need oauth, or access tokens are enough
- what replaces sqlite if the host can't run `node:sqlite` (`better-sqlite3` or mysql)
- whether the sheet's on-edit trigger is worth having, or the "sync now" menu and the cadence are enough
