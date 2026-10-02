# cloudflare check

a throwaway hono worker with a d1 database that answers, with numbers, whether cloudflare's free plan can run pomuku's backend. the [host check](../host-check/README.md) found that the shared host can't run node at all, so this is the same question asked of cloudflare. the outcome is in [architecture](../../docs/architecture.md): the backend goes to cloudflare, and the sync runs without a scheduled trigger. the worker and its database were removed once the numbers were in (see [removing it](#removing-it)); the code stays to repeat the check.

## what answers what

| question | how it's answered |
| --- | --- |
| how fast does it answer? | `warm`: the health check, one row, a whole 1000-row table and a save (the row and its outbox entry in one transaction), each over a fresh connection |
| does the free plan's cpu limit leave room for a sheet pull? | `cpu`: the same requests, plus a sheet compared cell by cell with the database and the last synced snapshot, while reading the cpu time cloudflare logs for each; repeated at 500, 2000 and 5000 rows |
| does a trigger run every minute on the free plan? | the worker's schedule writes a row each time it runs; `ticks` shows the gaps |
| how far are the daily d1 caps? | every answer carries the rows d1 counted as read and written |

a worker can't time its own cpu, because its clock only moves while it waits on something. that's why cpu time comes from the logs, and why the answers only report wall time (`app`) and the queries' own time (`sql`).

## what's here

- `src/worker.js`: the worker. only `/health` is open; everything else needs the `x-check-secret` header
- `src/shared.js`: the shape of the test data and the comparison a pull runs, shared with the measure script
- `scripts/measure.mjs`: every measurement, run from your machine; each run also lands in `results/` (not committed)
- `wrangler.jsonc`: the worker's settings: the d1 binding, the per-minute trigger, logs switched on

## running it locally

```sh
npm install
echo 'CHECK_SECRET=local' > .dev.vars
npm run dev                             # http://localhost:8787/health
```

with `BASE_URL=http://localhost:8787` and `CHECK_SECRET=local` in `.env.local`, every `measure` command except `cpu` works against the local worker.

## on cloudflare

### 1. account and sign-in

1. create a free cloudflare account
2. `npx wrangler login` (opens the browser), then `npx wrangler whoami` to confirm

### 2. database, secret, deploy

```sh
npx wrangler d1 create pomuku-cloudflare-check   # copy the database_id into wrangler.jsonc
openssl rand -hex 24                             # the secret; keep it for .env.local
npx wrangler secret put CHECK_SECRET
npm run deploy                                   # prints the worker's workers.dev address
cp .env.example .env.local                       # fill in BASE_URL and CHECK_SECRET
npm run measure -- probe
```

the first deploy on a new account asks to register a `workers.dev` subdomain.

### 3. measure

```sh
npm run measure -- seed 1000
npm run measure -- warm 20
npm run measure -- compare 1000
npm run measure -- cpu 1000
```

then the larger sheets, reseeding each time:

```sh
npm run measure -- seed 500  && npm run measure -- cpu 500
npm run measure -- seed 2000 && npm run measure -- cpu 2000
npm run measure -- seed 5000 && npm run measure -- cpu 5000
```

an outcome of `exceededCpu`, or a 1102 error page, is the free plan's limit being hit.

leave the worker deployed for an hour or more, then:

```sh
npm run measure -- ticks
```

a median gap of 60 s with none much longer means the trigger runs every minute.

## results

### 2 october 2026: free plan, measured from italy (served from milan)

the worker and its d1 database (region: eastern europe) on a new free account, at a `workers.dev` address. every request opened a fresh connection, which alone costs about 75 ms (dns, connect, tls).

**request time, 1000 rows of 20 columns in the table (20 requests each):**

| request | total, median (min–max) | inside the worker | d1 rows |
| --- | --- | --- | --- |
| health check | 102 ms (97–129) | 0–1 ms | none |
| one row | 124 ms (107–140) | 10 ms | 1 read |
| the whole table (717 KB of json) | 216 ms (194–243) | 20 ms | 1000 read |
| a save (row and outbox entry) | 131 ms (117–157) | 26 ms | 2 read, 3 written |

for comparison, the apps script backends answer their health check in 1.5 s on a good day and 8–60 s on a bad one.

**cpu time, as cloudflare logged it (the free plan allows 10 ms per request):**

| rows in the table | whole table | compare a sheet with the database | sheet size |
| --- | --- | --- | --- |
| 500 | 3–5 ms | 6–11 ms | 272 KB |
| 1000 | 7 ms | 15–31 ms | 545 KB |
| 2000 | 21 ms | 28–41 ms | 1.1 MB |
| 5000 | 29–36 ms | 45–105 ms | 2.8 MB |

a health check, a single-row read and a save each used 0–2 ms at every size.

no request was cut off, even at 105 ms: cloudflare allows occasional overruns and only ends workers that go over consistently (error 1102). so a pull of more than about 500 rows of this width would run over the limit every time it runs, and can't be relied on as it is. the apps' real sheets are smaller than that today (the largest catalog is about 240 KB of json), but a pull should still skip the comparison when the sheet hasn't changed, and compare one tab per run.

**d1's daily caps (5 million rows read, 100,000 written):** seeding 1000 rows into two tables counted as 4000 rows written, a save as 3. reading the whole table counts every row, so 5000 full reads of a 1000-row table would reach the read cap; the apps' device copies keep full reads rare.

**the per-minute trigger:** the first run came about 15 minutes after the first deploy. over the next hour it ran 61 times, exactly 60 s apart, each starting about 1.07 s after its scheduled time.

**limits found in cloudflare's documentation while measuring:** the free plan allows 5 scheduled triggers per account and 100,000 requests a day. one worker per app with its own trigger fits five apps, not six; beyond that, one scheduling worker would have to call the others, or the account moves to the paid plan.

## removing it

```sh
npx wrangler delete                              # the worker and its trigger
npx wrangler d1 delete pomuku-cloudflare-check
```
