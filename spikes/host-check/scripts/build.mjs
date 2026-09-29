/**
 * Bundles the app into one commonjs file, dist/app.js, with hono inside it and
 * no `node_modules` needed on the host. Commonjs because passenger's node
 * loader `require()`s the startup file, which older passenger versions can't
 * do with an es module.
 */
import { build } from 'esbuild'
import { statSync, writeFileSync } from 'node:fs'

const outfile = 'dist/app.js'

await build({
  entryPoints: ['src/server.js'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  // the oldest node @hono/node-server supports, so a host with an older node
  // still starts and reports its version instead of failing on syntax
  target: 'node20',
  minify: false,
  legalComments: 'inline',
})

// uploaded next to app.js as the app root's package.json; without
// "type": "module", node and passenger load app.js as commonjs
writeFileSync('dist/package.json', `${JSON.stringify({ name: 'pomuku-host-check', private: true, main: 'app.js' }, null, 2)}\n`)

console.log(`${outfile}: ${(statSync(outfile).size / 1024).toFixed(1)} KB`)
