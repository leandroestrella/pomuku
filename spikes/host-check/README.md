# host check

a throwaway hono app, deployed through cpanel's "setup node.js app", that answers with numbers whether the shared host can run pomuku's backend as planned in [architecture](../../docs/architecture.md). the outcome decides whether the backend stays on cpanel node, falls back to php, or moves to cloudflare workers. once the numbers are in the architecture doc, the app is removed from the host (see [removing it](#removing-it)).

## what answers what

| question | how it's answered |
| --- | --- |
| does the plan allow node apps, and how many? | cpanel: is "setup node.js app" there, and does the plan list a cap? (resource usage page, or the host's plan sheet) |
| is node 24 offered? | the versions in the setup node.js app dropdown; `report` shows the one actually running |
| does `node:sqlite` work without flags? | `report` → `sqlite`: opens a file, writes a row and 1000 more in one transaction, and lists any warning node printed |
| memory and process limits | `report` → `env` (ulimits, cgroup, heap limit), then `limits`, which steps memory and child processes up until one fails; cpanel's resource usage page for the plan's stated numbers |
| can cron run every minute? | a `* * * * *` cron job calls `/api/cron`, which records every call; `report` → `ticks` shows the gaps |
| cold start vs a warm request | `cold` restarts the app and times its first request; `warm` times a run of requests on a live process, next to a static file from the same host |
| does a per-minute cron keep it warm? | `ladder` with the cron off (how long an idle process survives), then with it on (whether it still dies); the tick log shows every process change |
| can it live under `/api` on a subdomain whose static files apache serves? | the app's url is set to `<subdomain>/api`; `probe` checks the static file, the page, the api, a deep link and an unknown api path |

## what's here

- `src/app.js`: the app. every endpoint answers under `/api/…` and at the root, and says which path reached it, because whether passenger strips `/api` is one of the things to find out. only `/health` is open; everything else needs the `x-check-secret` header
- `src/server.js`: the entry point
- `scripts/build.mjs`: bundles everything into `dist/app.js`, one commonjs file with no `node_modules`, the way the real backend will ship
- `scripts/deploy.sh`: uploads the bundle and the static page over ftps and touches `tmp/restart.txt`
- `scripts/measure.mjs`: every measurement, run from your machine; each run also lands in `results/` (not committed)
- `static/`: a page and a tiny text file for the subdomain's document root, served by apache

## running it

needs node 22.13 or later locally (for `node:sqlite`).

```sh
npm install
CHECK_SECRET=local npm start            # http://localhost:3000/api/health
```

## on the host

### 1. set it up in cpanel

1. **subdomain:** create one (e.g. `check.<your domain>`); note its document root
2. **setup node.js app → create application:**
   - node.js version: the newest offered (note every version in the list)
   - application mode: production
   - application root: `pomuku-host-check` (outside `public_html`; the sqlite file goes in `data/` there)
   - application url: the subdomain, path `api`
   - application startup file: `app.js`
   - environment variables: `CHECK_SECRET` = a long random string (`openssl rand -hex 24`)
3. note what cpanel wrote into the subdomain's `.htaccess` (a passenger block); leave it in place
4. note the plan's limits on the resource usage page (physical memory, processes, entry processes)

### 2. deploy

```sh
cp .env.example .env.local              # fill in: BASE_URL, CHECK_SECRET, ftps, remote folders
npm run deploy
npm run measure -- probe
```

`probe` should show the static file and the page as `text/…` from apache, and `/api/health` as json from node. open `BASE_URL` in a browser too: the page asks `/api/health` on the same origin.

### 3. measure, cron off

before adding the cron job:

```sh
npm run measure -- report               # node version, sqlite, ulimits, env var names
npm run measure -- warm 30              # static file vs warm api
npm run measure -- cold 5               # 5 restarts, each first request timed
npm run measure -- concurrency 10       # one process or several?
npm run measure -- limits               # may kill the process: that's the answer
npm run measure -- ladder               # about 3 h; leave it running, touch nothing else
```

### 4. measure, cron on

add a cron job in cpanel, every minute (`* * * * *`), with your subdomain and secret. `%` has to be written `\%` in a crontab line:

```sh
echo "$(date -u +\%FT\%TZ) $(curl -sS -m 50 -o /dev/null -w '\%{http_code} \%{time_total}' -H 'x-check-secret: YOUR_SECRET' https://check.example.com/api/cron)" >> $HOME/pomuku-host-check/cron.log 2>&1
```

`cron.log` in the application root then holds how long each cron call took from the host itself. let it run for at least a day, then:

```sh
npm run measure -- ladder               # again: does the process now survive?
npm run measure -- report               # ticks: gaps between calls, process changes
```

a median gap of 60 s, no gaps over 90 s, and few process changes mean cron runs every minute and keeps the app warm.

### 5. the spa fallback

the apps' web builds send unknown paths to `index.html`. to check that this can live next to the passenger block without swallowing `/api`, add below cpanel's block in the subdomain's `.htaccess`:

```apache
RewriteEngine On
RewriteCond %{REQUEST_URI} !^/api(/|$)
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^ index.html [L]
```

then `npm run measure -- probe`: the deep link should now be the page (html, 200), and the unknown api path still node's json 404.

## results

### 29 september 2026: the host has no node

the app never got deployed. probed from the account (a one-off script run by cron, since the account has no shell) and through the cpanel api:

- **no way to run node apps.** cloudlinux isn't installed (no `cloudlinux-selector`, no `/proc/lve`), so there's no "setup node.js app". cpanel's own application manager is switched off for the account ("You do not have the feature passengerapps"), and neither passenger nor any `ea-nodejs` package is on the server. there's no `node` binary at all. turning any of this on needs the hosting provider: the whm token on hand is refused (403).
- **no per-account limits either:** no cloudlinux lve, `ulimit -u` 240301, open files 1024, and a 10-cpu, 60 gb server shared by its accounts.
- **cron every minute works:** a `* * * * *` job ran on the minute. cron jobs run in jailshell with `curl`, `uapi` and `cpapi2` available.
- **php is there:** php-fpm with opcache, 8.0 by default and 8.1, 8.3 and 8.4 selectable per subdomain (multiphp). sqlite 3.26 through pdo and the sqlite3 extension, memory_limit 256M, max_execution_time 120 s. 1000 inserts in one transaction took 6 ms.
- **php vs a static file, fresh https connection each time (6 requests each):** static total 0.11–0.23 s, php 0.14–0.28 s, for a script that also created a database and wrote 1000 rows (75 ms of php time).

so the planned backend (hono on cpanel node) can't run here as the host is set up. the choice is between asking the provider to enable node apps (then running the steps above), php on this host, or cloudflare workers.

### table

| question | answer |
| --- | --- |
| node apps allowed, how many | none: no cloudlinux, application manager off, no node installed |
| node versions offered | none |
| `node:sqlite` without flags | n/a (php's pdo sqlite works: sqlite 3.26) |
| memory limit | no account limit found (php: memory_limit 256M) |
| process limit | `ulimit -u` 240301; no lve |
| concurrent requests | n/a |
| cron every minute | yes |
| warm request (ttfb, median) | n/a (php: 0.14–0.28 s total with a fresh connection) |
| static file (ttfb, median) | 0.11–0.23 s total with a fresh connection |
| cold start (first request after a restart) | n/a |
| idle process survives | n/a |
| cron keeps it warm | n/a |
| under `/api` next to apache's static files | n/a |
| spa fallback alongside `/api` | n/a |

## removing it

1. cpanel → cron jobs: delete the `/api/cron` job
2. cpanel → setup node.js app: stop, then delete the application
3. delete the application root folder (with `data/` and `cron.log`) in the file manager
4. delete the subdomain, and its document root folder
