/**
 * Loads every package's built entry points in plain node, as an app's tests
 * and tools do. A bundler forgives things node doesn't (an import without its
 * file extension, for one), so a package can build and bundle fine and still
 * not load: this is what tells, before a release.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

let failed = 0
for (const name of readdirSync(new URL('../packages', import.meta.url))) {
  const folder = new URL(`../packages/${name}/`, import.meta.url)
  const manifest = JSON.parse(readFileSync(new URL('package.json', folder), 'utf8'))
  for (const [entry, target] of Object.entries(manifest.exports ?? {})) {
    const file = typeof target === 'string' ? target : target.default
    if (!file?.endsWith('.js')) continue
    try {
      await import(pathToFileURL(new URL(file, folder).pathname).href)
      console.log(`ok    ${manifest.name}${entry === '.' ? '' : entry.slice(1)}`)
    } catch (error) {
      failed++
      console.error(`FAIL  ${manifest.name}${entry === '.' ? '' : entry.slice(1)}: ${error.message}`)
    }
  }
}
process.exit(failed ? 1 : 0)
