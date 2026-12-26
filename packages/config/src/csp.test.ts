/** The content security policy: what it allows, and that `vite build` writes it into the page it makes. */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { contentSecurityPolicy, policy, type PolicyOptions } from '../csp.js'

const directive = (text: string, name: string) => text.split('; ').find((part) => part.startsWith(`${name} `))?.split(' ').slice(1)

describe('the policy', () => {
  it("allows the app itself, google's sign-in and the backend, and nothing else", () => {
    const text = policy({ api: 'https://my-app.someone.workers.dev' })
    expect(directive(text, 'script-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/client'])
    expect(directive(text, 'connect-src')).toEqual(["'self'", 'https://my-app.someone.workers.dev', 'https://accounts.google.com/gsi/'])
    // the signed-in person's picture
    expect(directive(text, 'img-src')).toEqual(["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'])
    expect(directive(text, 'object-src')).toEqual(["'none'"])
    expect(directive(text, 'base-uri')).toEqual(["'self'"])
  })

  it('leaves google out of a page with no sign-in', () => {
    const text = policy({ signIn: false })
    expect(text).not.toContain('google')
    expect(directive(text, 'frame-src')).toEqual(["'none'"])
  })

  it('names the origin of a backend address, whatever follows it', () => {
    expect(directive(policy({ api: 'http://localhost:8787/' }), 'connect-src')).toContain('http://localhost:8787')
  })

  it('adds what an app says it loads', () => {
    const text = policy({ img: ['https:'], connect: ['https://openlibrary.org'], wasm: true })
    expect(directive(text, 'img-src')).toContain('https:')
    expect(directive(text, 'connect-src')).toContain('https://openlibrary.org')
    expect(directive(text, 'script-src')).toContain("'wasm-unsafe-eval'")
    expect(text).not.toContain("'unsafe-eval'")
  })
})

describe('a built page', () => {
  const inline = "\n      console.log('counted')\n    "
  let root: string

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'pomuku-csp-'))
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src/main.js'), "document.title = 'started'\n")
    writeFileSync(
      join(root, 'index.html'),
      `<!doctype html>\n<html>\n  <head>\n    <meta charset="UTF-8" />\n    <!-- <script>an old one</script> -->\n    <script>${inline}</script>\n  </head>\n` +
        '  <body>\n    <script type="module" src="/src/main.js"></script>\n  </body>\n</html>\n',
    )
    writeFileSync(join(root, '.env.production.local'), 'VITE_API_URL=https://my-app.someone.workers.dev\n')
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const page = async (options?: PolicyOptions) => {
    await build({ root, configFile: false, logLevel: 'silent', plugins: [contentSecurityPolicy(options)] })
    return readFileSync(join(root, 'dist/index.html'), 'utf8')
  }

  it('carries the policy right after its charset, naming its backend and the scripts written in it', async () => {
    const html = await page()
    expect(html).toMatch(/<meta charset="UTF-8" \/>\s*<meta http-equiv="Content-Security-Policy" content="default-src 'self'; /)
    expect(html).toContain('https://my-app.someone.workers.dev')
    const hashes = html.match(/'sha256-[^']+'/g)
    expect(hashes).toEqual([`'sha256-${createHash('sha256').update(inline).digest('base64')}'`])
    // and what the hash was made from is what the page still says
    expect(html).toContain(`<script>${inline}</script>`)
  })
})
