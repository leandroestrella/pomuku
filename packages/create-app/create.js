/**
 * Makes a new app on pomuku from the template next to this file: a folder
 * with the app's backend (server/), its web app (web/) and its sheet's sync
 * script (apps-script/), plus the settings of its two instances, a dev one and
 * a production one, written to files git ignores.
 */
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** pomuku's version: the template's packages are all this one, as they're released together. */
export const version = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version

/**
 * What a folder's name becomes as the app's name: lowercase, dashes for the
 * rest, as a worker and a d1 database want it.
 *
 * @param {string} folder
 */
export function nameOf(folder) {
  return basename(resolve(folder))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** A name a worker can have: lowercase letters, digits and dashes, starting with a letter. */
const VALID = /^[a-z][a-z0-9-]{0,53}$/

/**
 * The sheet's sync script, as the server package ships it: looked for in the
 * `node_modules` folders above this one, where npm put the server package.
 */
function sheetScript() {
  for (let folder = here; ; folder = dirname(folder)) {
    const file = join(folder, 'node_modules', '@lndrstrll', 'pomuku-server', 'sheet-script', 'Code.js')
    if (existsSync(file)) return readFileSync(file, 'utf8')
    if (dirname(folder) === folder) throw new Error("can't find @lndrstrll/pomuku-server's sheet script; reinstall @lndrstrll/create-pomuku")
  }
}

/** A long random text, for the sheet's script and the worker to share. */
const secret = () => randomBytes(32).toString('base64url')

/**
 * @param {object} options
 * @param {string} options.target the folder to make; it must not exist, or be empty
 * @param {string} [options.name] the app's name; the folder's when left out
 * @returns {{ target: string, name: string }}
 */
export function createApp({ target, name = nameOf(target) }) {
  if (!VALID.test(name)) throw new Error(`"${name}" can't be an app's name: lowercase letters, digits and dashes, starting with a letter`)
  const root = resolve(target)
  if (existsSync(root) && readdirSync(root).length > 0) throw new Error(`${root} already has files in it`)
  mkdirSync(root, { recursive: true })

  cpSync(join(here, 'template'), root, { recursive: true })
  fill(root, { '{{app}}': name, '{{version}}': version })

  // npm leaves .gitignore files out of a package, so the template's are named without the dot
  for (const folder of ['.', 'server']) renameSync(join(root, folder, '_gitignore'), join(root, folder, '.gitignore'))

  writeFileSync(
    join(root, 'apps-script', 'sync.js'),
    `/**\n * ${name}: the sheet's side of the sync with the worker backend (server/).\n *\n` +
      ` * This is pomuku's sheet script, as shipped in @lndrstrll/pomuku-server\n` +
      ` * (sheet-script/Code.js), kept here so \`clasp push\` puts it in the sheet's\n` +
      ` * bound project. Change it there, not here, and copy the new version over.\n */\n\n` +
      sheetScript(),
  )

  // the two instances' own settings, which git ignores: the same as wrangler.jsonc, each with its own worker and database
  const settings = readFileSync(join(root, 'server', 'wrangler.jsonc'), 'utf8')
  writeFileSync(join(root, 'server', 'wrangler.local.jsonc'), settings)
  writeFileSync(join(root, 'server', 'wrangler.dev.local.jsonc'), settings.replaceAll(`"${name}"`, `"${name}-dev"`))
  // and the secret each one shares with its sheet's script
  writeFileSync(join(root, 'server', '.prod.vars'), `SYNC_SECRET=${secret()}\n`)
  writeFileSync(join(root, 'server', '.dev.vars'), `SYNC_SECRET=${secret()}\n`)

  return { target: root, name }
}

/** Puts the app's name and pomuku's version into every file of the template. */
function fill(folder, values) {
  for (const entry of readdirSync(folder)) {
    const path = join(folder, entry)
    if (statSync(path).isDirectory()) {
      fill(path, values)
      continue
    }
    const text = readFileSync(path, 'utf8')
    const filled = Object.entries(values).reduce((result, [key, value]) => result.replaceAll(key, value), text)
    if (filled !== text) writeFileSync(path, filled)
  }
}
