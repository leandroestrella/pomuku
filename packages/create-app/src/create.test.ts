/**
 * A new app made from the template, in a folder of its own: it has to build
 * and pass its own tests, on the packages as they are in this checkout. Its
 * parts are given this repo's node_modules rather than an install from npm,
 * so this runs offline and in seconds; that every package the app imports is
 * in its package.json is checked on its own.
 */
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp, nameOf, version } from '../create.js'

const run = promisify(execFile)
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const modules = join(repo, 'node_modules')

let folder: string
let app: string

/** Runs an npm script in a part of the app, as its maintainer would; says what it printed if it fails. */
async function npm(part: string, script: string) {
  // the app's own vitest mustn't think it's running inside this one, and what it
  // prints is matched as plain text: in a terminal vitest asks for colours (FORCE_COLOR)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('VITEST') && !['NODE_ENV', 'FORCE_COLOR'].includes(key)))
  env.NO_COLOR = '1'
  try {
    return (await run('npm', ['run', script], { cwd: join(app, part), env, maxBuffer: 64 * 1024 * 1024 })).stdout
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string }
    throw new Error(`npm run ${script} in ${part}/ failed:\n${stdout}\n${stderr}`)
  }
}

/** Gives a part of the app this repo's packages, as if npm had installed them there. */
function linkModules(part: string) {
  const own = join(app, part, 'node_modules')
  mkdirSync(join(own, '.bin'), { recursive: true })
  for (const entry of readdirSync(modules)) if (entry !== '.bin') symlinkSync(join(modules, entry), join(own, entry))
  for (const bin of readdirSync(join(modules, '.bin'))) symlinkSync(join(modules, '.bin', bin), join(own, '.bin', bin))
  // npm links a workspace package's command only if it was built when installed
  const migrations = join(own, '.bin', 'pomuku-migrations')
  if (!existsSync(migrations)) {
    writeFileSync(migrations, `#!/bin/sh\nexec node "${join(repo, 'packages/server/dist/cli.js')}" "$@"\n`, { mode: 0o755 })
  }
}

/** Every file of a folder, its path relative to it, leaving out what npm installed and what was built. */
function files(root: string, prefix = ''): string[] {
  return readdirSync(join(root, prefix)).flatMap((entry) => {
    const path = join(prefix, entry)
    if (['node_modules', 'dist', '.wrangler'].includes(entry)) return []
    return statSync(join(root, path)).isDirectory() ? files(root, path) : [path]
  })
}

beforeAll(async () => {
  // the app runs on the built packages, as it would on the published ones
  await run('npm', ['run', 'build'], { cwd: repo })
  folder = mkdtempSync(join(tmpdir(), 'pomuku-create-'))
  app = createApp({ target: join(folder, 'Tide Pool') }).target
}, 120_000)
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('making an app', () => {
  it('names it after its folder, as a worker can be named', () => {
    expect(nameOf('/somewhere/Tide Pool')).toBe('tide-pool')
    expect(readFileSync(join(app, 'server/wrangler.jsonc'), 'utf8')).toContain('"name": "tide-pool"')
    expect(() => createApp({ target: join(folder, 'other'), name: '9 lives' })).toThrow(/can't be an app's name/)
  })

  it('refuses a folder that already has files in it', () => {
    expect(() => createApp({ target: app })).toThrow(/already has files/)
  })

  it('fills in the name and the packages version everywhere, and leaves no gap', () => {
    for (const file of files(app)) expect(readFileSync(join(app, file), 'utf8'), file).not.toMatch(/\{\{(app|version)\}\}/)
    const server = JSON.parse(readFileSync(join(app, 'server/package.json'), 'utf8'))
    expect(server.dependencies['@lndrstrll/pomuku-server']).toBe(`^${version}`)
  })

  it('writes each instance its own settings and secret, in files git ignores', async () => {
    const dev = readFileSync(join(app, 'server/wrangler.dev.local.jsonc'), 'utf8')
    expect(dev).toContain('"name": "tide-pool-dev"')
    expect(dev).toContain('"database_name": "tide-pool-dev"')
    expect(readFileSync(join(app, 'server/wrangler.local.jsonc'), 'utf8')).toContain('"database_name": "tide-pool"')
    const secrets = ['.dev.vars', '.prod.vars'].map((file) => readFileSync(join(app, 'server', file), 'utf8'))
    expect(secrets[0]).toMatch(/^SYNC_SECRET=[\w-]{40,}\n$/)
    expect(secrets[0]).not.toBe(secrets[1])

    await run('git', ['init', '-q'], { cwd: app })
    const local = ['server/wrangler.local.jsonc', 'server/wrangler.dev.local.jsonc', 'server/.dev.vars', 'server/.prod.vars', 'web/.env.production.local', 'apps-script/.clasp.json', 'apps-script/.clasp.prod.json']
    const { stdout } = await run('git', ['check-ignore', ...local], { cwd: app })
    expect(stdout.trim().split('\n')).toEqual(local)
    // and none of what the app needs is ignored
    const { stdout: shown } = await run('git', ['ls-files', '--others', '--exclude-standard'], { cwd: app })
    expect(shown.split('\n')).toEqual(expect.arrayContaining(['server/wrangler.jsonc', 'apps-script/.clasp.example.json', 'web/.env.example', 'apps-script/sync.js']))
  })

  it("carries the server package's sheet script", () => {
    const script = readFileSync(join(app, 'apps-script/sync.js'), 'utf8')
    expect(script).toContain(readFileSync(join(repo, 'packages/server/sheet-script/Code.js'), 'utf8'))
  })

  it('lists in its package.json every package each part imports', () => {
    for (const part of ['server', 'web']) {
      const manifest = JSON.parse(readFileSync(join(app, part, 'package.json'), 'utf8'))
      const declared = new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }))
      for (const file of files(join(app, part)).filter((path) => /\.tsx?$/.test(path))) {
        for (const [, specifier] of readFileSync(join(app, part, file), 'utf8').matchAll(/from '([^'.][^']*)'/g)) {
          if (specifier!.startsWith('node:')) continue
          const name = specifier!.split('/').slice(0, specifier!.startsWith('@') ? 2 : 1).join('/')
          expect(declared, `${part}/${file} imports ${name}`).toContain(name)
        }
      }
    }
  })
})

describe('the app it makes', () => {
  beforeAll(() => {
    linkModules('server')
    linkModules('web')
  })

  it('checks its types, passes its tests and bundles its worker', async () => {
    await npm('server', 'typecheck')
    expect(await npm('server', 'test')).toMatch(/Tests\s+\d+ passed/)
    expect(await npm('server', 'build')).toContain('--dry-run: exiting now.')
  }, 120_000)

  it('has migrations that match its schema', async () => {
    expect(await npm('server', 'migrations')).toContain('nothing to write')
  }, 60_000)

  it('builds its web app and passes its tests', async () => {
    await npm('web', 'build')
    // with a policy that lets in no script but its own and google's
    expect(readFileSync(join(app, 'web/dist/index.html'), 'utf8')).toContain(`script-src 'self' https://accounts.google.com/gsi/client;`)
    expect(await npm('web', 'test')).toMatch(/Tests\s+\d+ passed/)
  }, 120_000)
})
