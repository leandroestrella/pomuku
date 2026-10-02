# cloudflare check

a throwaway hono worker with a d1 database that answers, with numbers, whether cloudflare's free plan can run pomuku's backend. the [host check](../host-check/README.md) found that the shared host can't run node at all, so this is the same question asked of cloudflare. the outcome goes into [architecture](../../docs/architecture.md); afterwards the worker and its database are removed (see [removing it](#removing-it)).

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

not measured yet.

## removing it

```sh
npx wrangler delete                              # the worker and its trigger
npx wrangler d1 delete pomuku-cloudflare-check
```
