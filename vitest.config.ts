import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const source = (name: string, file: string) => fileURLToPath(new URL(`./packages/${name}/src/${file}`, import.meta.url))
const server = (file: string) => source('server', file)

export default defineConfig({
  resolve: {
    // the example app imports the packages by name; tests read their source,
    // so nothing has to be built first
    alias: [
      { find: /^@lndrstrll\/pomuku-server$/, replacement: server('index.ts') },
      { find: /^@lndrstrll\/pomuku-server\/schema$/, replacement: server('schema.ts') },
      { find: /^@lndrstrll\/pomuku-server\/node$/, replacement: server('db/node-sqlite.ts') },
      { find: /^@lndrstrll\/pomuku-server\/testing$/, replacement: server('testing.ts') },
      { find: /^@lndrstrll\/pomuku-data$/, replacement: source('data', 'index.ts') },
      { find: /^@lndrstrll\/pomuku-data\/react$/, replacement: source('data', 'react.ts') },
      { find: /^@lndrstrll\/pomuku-i18n$/, replacement: source('i18n', 'index.ts') },
      { find: /^@lndrstrll\/pomuku-ui$/, replacement: source('ui', 'index.ts') },
      { find: /^@lndrstrll\/pomuku-auth$/, replacement: source('auth', 'index.ts') },
    ],
  },
  test: {
    include: ['packages/*/src/**/*.test.{ts,tsx}', 'examples/*/src/**/*.test.{ts,tsx}', 'site/src/**/*.test.{ts,tsx}', 'telegram/src/**/*.test.ts'],
  },
})
