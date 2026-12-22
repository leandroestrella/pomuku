#!/usr/bin/env node
/**
 * npm create @lndrstrll/pomuku <folder> [--name <app>]
 */
import { relative } from 'node:path'
import { createApp } from './create.js'

const args = process.argv.slice(2)
const flag = args.indexOf('--name')
const name = flag === -1 ? undefined : args[flag + 1]
const target = args.find((arg, index) => !arg.startsWith('--') && (flag === -1 || index !== flag + 1))

if (!target || (flag !== -1 && !name)) {
  console.error('usage: npm create @lndrstrll/pomuku <folder> [-- --name <app>]')
  process.exit(1)
}

try {
  const app = createApp({ target, name })
  const folder = relative(process.cwd(), app.target) || '.'
  console.log(`
🫛 ${app.name} is in ${folder}

  cd ${folder}/server && npm install && npm test
  cd ../web && npm install && npm run dev     # on sample data, with no backend

the readme says how to give it its dev and production instances.
their settings are in server/wrangler.dev.local.jsonc and server/wrangler.local.jsonc,
which git ignores.
`)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
