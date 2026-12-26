# architecture

what pomuku is made of, and why. this is a record of decisions taken before any code was written; each section says what's settled and what's still open. the first step, checking where the backend can run, is done: the shared host can't run node, and cloudflare's free plan can.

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
    WEB -->|/api/v1| API[app's backend<br/>hono on a cloudflare worker]
    AI[assistant or<br/>other tool] -->|mcp or rest,<br/>access token| API
    API --> DB[(d1: sqlite)]
    API -->|after a save,<br/>on a visit| SYNC[sheet sync]
    SYNC <-->|sheets api,<br/>service account| SHEET[(google sheet)]
    ME[you, in the sheet] -->|bulk edits| SHEET
    SHEET -.->|"sync now" menu| API
```

each app is its own service: its own backend, database, sheet, secrets and deploy, all built from pomuku's shared packages.

## data: a database in the middle, the sheet kept in sync

the app reads and writes only its own database. the sheet stays a complete, editable copy, kept in sync in both directions. nothing runs on a timetable: every sync is started by a request, a save, a visit or the sheet's own menu.

**app → sheet (push).** a write goes into the database and into an outbox table in the same transaction, and the person gets their answer straight away. the outbox is then pushed to the sheet right after the answer has gone out, so the sheet is a few seconds behind. only the cells the app changed are written, so an edit made in the sheet to another cell of the same row isn't lost. a push that fails stays in the outbox and goes out with the next one: on the next save, the next visit, or the sheet's "sync now".

**sheet → app (pull).** a pull runs when the sheet asks for one ("sync now", below) and when someone opens the app and the last look at the sheet is more than a few minutes old: the web app sends a request of its own for it, so the pull has a request's whole cpu allowance to itself. it first asks whether the sheet has changed since the last pull, and stops there if it hasn't. google only says that the sheet changed, not where, so every tab is then looked at, one tab per run and a hundred changed rows at most per run. each row is compared with the snapshot taken at the last sync, so it's clear which side changed what (a three-way merge):

- a field changed only in the sheet: applied to the database
- the same field changed on both sides: the app's value wins when its change is pushed, and the sheet's value is written to history so nothing is lost silently
- a row deleted in the sheet: archived, where the table has an archived column; otherwise removed, with its fields kept in history
- a tab that lost more than half its rows at once: left as it was and reported, unless the sync is asked to remove them, since that's more likely a slip than an intention
- a new row without an id: gets an id minted and written back to the sheet
- a value that doesn't validate: skipped and listed on the sheet's validation tab

the sheet's header names are the contract, as they already are today: columns can be reordered freely, but renaming a header breaks the mapping until the schema is updated.

**sync now.** a tiny script bound to the sheet adds a menu to run a pull immediately after a bulk edit, calling the backend's sync endpoint with a shared secret. the same menu can also make edits sync by themselves: it installs a trigger on the sheet that asks for a pull shortly after someone edits (an installable trigger, since a simple `onEdit` isn't allowed to call out to the backend). it stays optional, per sheet: the menu and the pull on a visit are enough on their own. apps script's slowness doesn't matter here: nobody is waiting on it.

**first import.** moving an app onto pomuku starts by building its database from the existing sheet. it's the same pull, run until every row is in: a row with an id keeps it, a row without one gets one.

**why no timetable.** a scheduled run every minute would retry a failed push sooner, but cloudflare's free plan allows 5 scheduled triggers per account, so five apps at most, and each run would spend the plan's small cpu allowance comparing a sheet that usually hasn't changed. without one, a sheet left stale by a failed push catches up as soon as anyone opens the app or uses the sheet's menu, which are the only moments a stale sheet matters. an app that wants the safety net can still add a trigger.

**if pomuku stops working,** the sheet is a few seconds behind at most (unless a push had failed since the last visit), the daily sheet backups keep running, and the database can be exported as a sqlite file.

## backend: javascript on cloudflare workers

decided: [hono](https://hono.dev) on cloudflare workers, with d1 (cloudflare's hosted sqlite) as the database, on the free plan. one worker and one database per app.

the first plan was hono on node on the shared host the apps already use. the host turned out to have no way to run node (no cloudlinux, cpanel's application manager switched off, no node installed; only the provider could change that), so the same check was run on cloudflare. both are written up with their numbers: [spikes/host-check](../spikes/host-check/README.md) and [spikes/cloudflare-check](../spikes/cloudflare-check/README.md).

- **why javascript:** the apps' backend logic is already javascript, kept in pure functions with unit tests, so most of it moves over instead of being rewritten. rules the browser also needs (ids, units, validation, the data model) are written once and imported by both sides, where a php backend would need a second copy of each, kept in step by hand. everything ships through one package registry.
- **how fast:** measured on 2 october 2026 from italy, over a fresh connection each time, with 1000 rows of 20 columns: health check 102 ms, one row 124 ms, the whole table 216 ms, a save with its outbox entry 131 ms (medians).
- **the cpu limit:** the free plan allows 10 ms of cpu per request. reads and saves used 0–7 ms. comparing a sheet with the database used 6–11 ms at 500 rows and 15–31 ms at 1000, and wasn't cut off (cloudflare tolerates occasional overruns, and ends workers that go over consistently). so a pull has to stay small: skip it when the sheet hasn't changed, and compare one tab per run. if an app's sheets outgrow that, the paid plan (about $5 a month for the account) lifts the limit.
- **the daily caps:** d1's free plan allows 5 million rows read and 100,000 written a day, and fails queries until midnight utc beyond that; workers allow 100,000 requests a day. a save counts as 3 rows written; reading a whole table counts every row, which the apps' device copies keep rare.
- **database:** d1 behind a small adapter, so `node:sqlite`, `better-sqlite3` or mysql can replace it on another host.
- **work after the answer:** a worker can keep working once the response has gone out, which is how a save pushes to the sheet without making anyone wait.
- **portability:** hono runs unchanged on node, cloudflare workers, bun and deno, so a self-hoster, or pomuku itself later, can run on a vps or docker with no rewrite.

alternatives considered:

| option | why not (for now) |
| --- | --- |
| keep apps script and cache harder | the first load and every save still wait on apps script |
| a server calling the sheets api directly, with no database | reliable, but 0.3–1 s per call, a quota of 60 reads per minute per user, and google plans to charge for over-quota use |
| hono on node on the shared host | the host can't run node, and only the provider could enable it |
| php on the shared host | fast there (0.14–0.28 s with sqlite), on a host already paid for, with no plan limits; but the logic would be rewritten in php, and every rule the browser also needs would live in two languages for good |
| supabase | the free tier pauses a project after 7 days without use, a bad fit for household apps that sit idle |
| firebase | syncing to the sheet needs cloud functions, which need a paid plan |

## where each part is served

decided (5 november 2026): the api stays on its `workers.dev` address (`<app>.pomuku.workers.dev`), and the web builds stay on the shared host, deployed over ftps on a merge into master. the web app calls the api across origins, so the backend answers cors for the origins it's told to allow (`ALLOWED_ORIGINS`) and sign-in uses bearer tokens, not cookies.

- **why not the apps' own domain for the api:** a worker can only answer on a domain whose dns is on cloudflare (keeping the dns elsewhere needs cloudflare's business plan). moving leandroestrella.com's dns means copying every record, the email ones (mx, spf, dkim, dmarc) above all, for a nicer address and nothing else.
- **why not the web builds on cloudflare:** serving each web build from its app's own worker (static assets, free) would give one deploy, one origin and no cors, and a self-hoster a working app on `workers.dev` with no other host. but the apps' addresses would need the same dns move, and the files that live next to the web builds on the shared host (georgie's covers, cibetti's and flax's files) would need a hostname of their own. two deploys per app and a cors setting were judged a smaller cost than that move.
- **what it means for a self-hoster:** two places, a free cloudflare account for the api, and any static host (ftp or otherwise) for the web build, pointed at the api's address when it's built; the api's `ALLOWED_ORIGINS` names where the web build is served.
- **if it's revisited:** the api doesn't change either way, so an app can move its web build into its worker on its own, once its domain's dns is on cloudflare.

## sign-in and access

- google sign-in, with the id token verified locally against google's published keys (cached), instead of a round trip to google's tokeninfo on every request
- an allowlist of people per app, as the users tab does today
- access tokens for machines: per app, read or write, named, revocable
- every write is recorded in history with the person or token that made it
- the sign-in is kept in the browser's storage, so the built page carries a content security policy: only the app's own scripts and google's run, and the page can talk only to its backend and what the app names. the build writes it as a tag in the page rather than a header of the host, so it works on any static host and names the backend the build is for
- new sign-in methods (passkeys, an emailed link) are added once, in pomuku, and reach every app on its next update

## api and mcp

- versioned rest routes (`/api/v1/…`) with real http status codes, which apps script can't return
- an openapi description generated from each app's schema and routes
- an mcp endpoint per app, built with the official typescript sdk, exposing its reads and writes as tools and authorised with the app's access tokens; oauth later if clients need it
- writes made by a token are logged under the token's name; deletes ask for confirmation; each token is rate-limited

## the telegram bot

[one bot](../telegram/README.md) feeds all the apps, instead of one bot per app: a person writes in one place, and the bot works out which app a message is for. it's a worker of its own, with a small database for what's waiting for an answer, and reaches the apps through the same api as any other client, so no app knows it exists.

- **a language model reads, the bot acts.** the model gets the message and a list of actions, and answers which one and with what words. it's never given an app's rows and never writes: the bot finds the row, checks every value against what the app allows, and describes the change.
- **every change waits for a tap**, including a line on the shopping list: a photo or a voice note can be misread, and one rule is easier to trust than a list of exceptions. what's shown is stored as the exact requests to send, so what was approved is what's made.
- **a value can be changed without the model.** the ✏️ menu puts a new value among the action's arguments and runs it again, so the checks and the defaults that depend on it are the same as the first time. the model is asked only for a value written in a way the bot can't read ("the sunday before last"), and then only that value is taken from its answer.
- **a tap counts once.** the row is claimed in the database before anything is sent, and additions carry a request id the app remembers, so telegram delivering twice, two quick taps or a lost answer never make two rows. the few requests an app can't recognise aren't offered again after a lost answer: the bot says it can't tell, and to check in the app.
- **an access token per person and app**, so that the history says who, and one person can be let go.
- **gemini's free tier**, as in the apps: no card, and photos and voice notes go to the same model as text, so there's no separate speech or receipt service. the cost is that google may use what's sent, which is why rows never are.
- **a recipe is read by cibetti, not by the bot** (`POST /import/draft`): the import prompt and the reading of quantities stay in one place, used by its editor and by the bot alike.

## each app is its own service

an app is one service: one backend, one database, one sheet, one deploy. its sign-in, sync and api come from pomuku as shared code, not as separate running services. splitting further (a sign-in service, a sync service, an image service) would add a network hop to every request, which is exactly the latency pomuku exists to remove, plus more deploys and more ways to fail. writing a feature once is achieved by sharing code; separating apps is achieved by separate services.

## repos: one for pomuku, one per app

every repo is public, so anyone can clone one app and run their own copy.

**pomuku** (this repo) publishes packages to npm under the `@lndrstrll` scope, each named `@lndrstrll/pomuku-<package>`. the scope is a personal one that other projects can publish under too, which is why every package carries the `pomuku-` prefix:

| package | what it holds |
| --- | --- |
| [ui](../packages/ui/README.md) | shadcn components, theme tokens (each app overrides colours, font, mascot), loading, busy and retry states, layout shell |
| [auth](../packages/auth/README.md) | sign-in on the web: provider, remembered account, sign-in wall |
| [data](../packages/data/README.md) | api client: device copies, background refresh, read retries, outdated-data refusal, offline save queue |
| [i18n](../packages/i18n/README.md) | setup and shared strings in english, italiano and español |
| [server](../packages/server/README.md) | the backend core: hono app factory, database adapter, sign-in, access tokens, history, sheet sync, images, backups, openapi, mcp |
| [config](../packages/config/README.md) | shared tsconfig, lint, test and build presets |
| [create-app](../packages/create-app/README.md) | the template a new app starts from, published as `@lndrstrll/create-pomuku` so that `npm create @lndrstrll/pomuku` finds it |

it also holds [an example app](../examples/library), a backend and a web app, that the packages are tested against.

**an app's repo** holds only what makes it itself: its schema (tables, sheet tabs, columns, ids, validation), its own endpoints, its pages, theme, mascot and words, its deploy settings with every value left blank, and a readme for whoever runs their own; the steps every app shares are in [deploy your own](deploy-your-own.md).

**keeping them from drifting apart:**

- packages are versioned with changesets; a breaking change is a new major version, and an app moves to it when it's ready
- renovate opens an update in every app repo when pomuku publishes, and merges it when the app's tests pass, so a shared fix reaches every active app without manual work
- an archived app simply stays on its last version and keeps working
- for local work, all repos are checked out side by side and linked through an uncommitted pnpm workspace, so a change in pomuku shows up in the apps before anything is published

why not one repo for everything: a stranger who wants their own cibetti should be able to clone cibetti alone, and an app should be archivable without touching the others. the cost, publishing and updating across repos, is paid by automation instead of by hand.

## order of work

1. check where the backend can run (done: [spikes/host-check](../spikes/host-check/README.md), [spikes/cloudflare-check](../spikes/cloudflare-check/README.md))
2. the server core, the sheet sync and the web packages, tested against the example app
3. georgie first: the simplest schema, already public, and slow today. run both backends side by side and compare before switching; keep apps script as a fallback for a while
4. then linkulino, cibetti and flax (done: all four apps run on pomuku since 25 december 2026, and apps script is left only with the sheets' sync menu). cibetti and flax have always been private, so each gets a secret scan of its full history before going public
5. the new-app template and the ["deploy your own" guide](deploy-your-own.md) (done)

## still open

- whether mcp clients will need oauth, or access tokens are enough
