import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const server = (file: string) => fileURLToPath(new URL(`./packages/server/src/${file}`, import.meta.url))

export default defineConfig({
  resolve: {
    // the example app imports the packages by name; tests read their source,
    // so nothing has to be built first
    alias: [
      { find: /^@lndrstrll\/pomuku-server$/, replacement: server('index.ts') },
      { find: /^@lndrstrll\/pomuku-server\/schema$/, replacement: server('schema.ts') },
      { find: /^@lndrstrll\/pomuku-server\/node$/, replacement: server('db/node-sqlite.ts') },
      { find: /^@lndrstrll\/pomuku-server\/testing$/, replacement: server('testing.ts') },
    ],
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'examples/*/src/**/*.test.ts'],
  },
})
