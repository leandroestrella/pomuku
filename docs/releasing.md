# releasing, and trying a change in an app first

how a change in pomuku reaches the apps: tried in an app on this machine, written down as a changeset, versioned, published to npm, then picked up by each app.

## trying a change in an app before it's published

the apps install pomuku's packages from npm. to see an unpublished change in one, build pomuku and install the packages from this folder instead, without touching the app's `package.json` or lock file:

```sh
# in pomuku
npm run build

# in the app's folder that uses the packages (its web/ or server/)
npm install --no-save ../../pomuku/packages/server ../../pomuku/packages/data
```

npm links each package to its folder here, so a later `npm run build` in pomuku shows up in the app with no new install (restart the app's dev server if it doesn't pick it up). name only the packages that changed, and the ones that depend on them (auth depends on data and ui; ui on i18n). when done, `npm ci` in the app puts the published versions back.

## writing down a change

every change an app would want to know about gets a changeset, in the same commit as the change:

```sh
npx changeset
```

it asks which packages the change touches and how big it is, and writes a file to `.changeset/`. the line it asks for is what an app's maintainer reads in the changelog: say what changed for an app, and anything they have to do (push the sheet script again, set a new option). the packages are versioned together, so naming one moves them all.

- **patch**: a fix; nothing to do in an app
- **minor**: something new an app can use, or a change an app may notice; nothing breaks. while pomuku is at 0.x, an app's `^0.1.2` doesn't reach a new minor by itself: it's taken on purpose
- **major**: an app has to change to keep working

## publishing

from `master`, once the changes are merged:

```sh
npm run version-packages   # the changesets become each package's version and CHANGELOG.md
git commit -am "pomuku: version 0.x.y"
npm login                  # the login lapses within a couple of days; publishing asks for a one-time code
npm run release            # builds, loads every package in plain node, runs the tests, publishes
git push
```

`npm run release` publishes only the versions not yet on npm, so running it again after a failure is safe.

## after publishing

npm takes a few minutes to serve the new versions. then make an app from them, somewhere outside this repo, and see it build:

```sh
npm create @lndrstrll/pomuku@latest try-out
cd try-out/server && npm install && npm test && npm run build
cd ../web && npm install && npm test && npm run build
```

`npm test` here can't stand in for this: it gives the app this repo's own `node_modules`, so it doesn't see what a fresh install brings.

each app moves to the new version in its own repo (`npm install @lndrstrll/pomuku-server@0.x.y` and the others it uses), runs its tests, and deploys its worker and web app as usual. a change to `packages/server/sheet-script/Code.js` also has to be pushed to each app's sheets with clasp, as its changelog line says.

a new app starts from `packages/create-app`, published with the others at the same version, so it depends on the version just released. whatever a change asks of the apps (a new setting, a new step) is made in its template too, in the same commit; `npm test` makes an app from it and builds it.
