#!/usr/bin/env node
/**
 * Writes an app's next database migration from its schema.
 *
 *   pomuku-migrations --schema src/schema.ts [--dir migrations]
 *
 * Compares the schema with `<dir>/snapshot.json` (what the last migration
 * left) and, if anything was added, writes the next numbered `.sql` file and
 * the new snapshot. `wrangler d1 migrations apply` then runs the file.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { EMPTY_SNAPSHOT, nextMigration, type Snapshot } from './migrate.js'
import type { Schema } from './schema.js'

function option(name: string, fallback?: string): string {
  const index = process.argv.indexOf(`--${name}`)
  const value = index === -1 ? fallback : process.argv[index + 1]
  if (!value) {
    console.error(`usage: pomuku-migrations --schema <file> [--dir migrations]`)
    process.exit(1)
  }
  return value
}

const schemaFile = resolve(option('schema'))
const dir = resolve(option('dir', 'migrations'))
const snapshotFile = join(dir, 'snapshot.json')

const module = (await import(pathToFileURL(schemaFile).href)) as { schema?: Schema; default?: Schema }
const schema = module.schema ?? module.default
if (!schema?.tables) {
  console.error(`${schemaFile} must export its schema as \`schema\` or as the default export`)
  process.exit(1)
}

const previous: Snapshot = existsSync(snapshotFile) ? JSON.parse(readFileSync(snapshotFile, 'utf8')) : EMPTY_SNAPSHOT
const existing = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.sql')).length : 0
const migration = nextMigration(previous, schema, existing)

if (!migration) {
  console.log('the database already matches the schema; nothing to write')
} else {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, migration.name), migration.sql)
  writeFileSync(snapshotFile, JSON.stringify(migration.snapshot, null, 2) + '\n')
  console.log(`wrote ${join(dir, migration.name)}`)
}
for (const left of migration?.leftInPlace ?? []) {
  console.log(`left in place (no longer in the schema, not dropped): ${left}`)
}
