# @lndrstrll/create-pomuku

starts a new app on pomuku, with everything working from the first commit:

```sh
npm create @lndrstrll/pomuku my-app
npm create @lndrstrll/pomuku my-app -- --name tide-pool   # a name other than the folder's
```

the app is named after its folder (`Tide Pool` → `tide-pool`), as a worker and a d1 database can be named. what it makes:

```
my-app/
  server/        a cloudflare worker on @lndrstrll/pomuku-server: a schema with one table, the worker,
                 its d1 migrations, tests on a local d1 and a sheet kept in memory,
                 and wrangler.jsonc with every id left blank
  web/           a vite and react app on the ui, auth, data and i18n packages, on sample data
                 until it's given a backend, with its own tests
  apps-script/   the sheet's sync menu (the server package's sheet-script/Code.js), pushed with clasp
  README.md      how to give it its two instances, in english, italiano (README.it.md) and español (README.es.md)
```

like georgie and linkulino, the app runs twice: a **dev** instance on a copy of the sheet, and the **production** one. each has its own worker, database and sync secret, written to files git ignores: `server/wrangler.dev.local.jsonc` and `server/wrangler.local.jsonc` (copies of `wrangler.jsonc`, the dev one named `<app>-dev`), and `server/.dev.vars` and `server/.prod.vars` with a long random `SYNC_SECRET` each. the web app's settings go in `web/.env.development.local` and `web/.env.production.local`, the sheet script's project ids in `apps-script/.clasp.json` and `.clasp.prod.json`.

the app depends on pomuku's packages at the version of this one: they're released together.

## working on the template

the template is `template/`, with `{{app}}` and `{{version}}` where the app's name and pomuku's version go, and its `.gitignore` files named `_gitignore` (npm leaves `.gitignore` files out of a package). its migrations are generated from its schema: after changing `template/server/src/schema.ts`, make an app from it and run `npm run migrations` there, then copy `server/migrations/` back.

`src/create.test.ts`, part of pomuku's `npm test`, makes an app into a temporary folder, gives it this checkout's built packages, and runs its type check, its tests, the worker's bundle and the web app's build. it also checks that its migrations match its schema, that the files holding real settings are ignored by git, and that every package the app imports is in its `package.json`. it doesn't install from npm, so it runs offline; to try the template on the published packages, make an app with `node packages/create-app/index.js <folder>` and `npm install` in its `server/` and `web/`.
