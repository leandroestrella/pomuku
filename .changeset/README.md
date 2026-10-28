# changesets

each change worth telling the apps about gets a file here, made with `npx changeset`: which packages it touches, whether it's a patch, a minor or a major change, and a line or two on what changed for an app. the packages are versioned together, so naming one moves them all.

`npm run version-packages` turns the files into each package's next version and its `CHANGELOG.md`; `npm run release` then publishes. [docs/releasing.md](../docs/releasing.md) has the whole round.
