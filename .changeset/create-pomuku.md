---
'@lndrstrll/create-pomuku': minor
---

a new package: `npm create @lndrstrll/pomuku <folder>` starts a new app on pomuku, working from the first commit. it makes the app's backend (a schema, its worker, d1 migrations, tests on a local d1 and a sheet kept in memory, wrangler settings with every id left blank), a web app on the ui, auth, data and i18n packages that runs on sample data until it's given a backend, the sheet's sync script, and readmes in english, italiano and español. the settings of a dev and a production instance, each with its own worker, database and sync secret, are written to files git ignores.
