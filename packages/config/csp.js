import { createHash } from 'node:crypto'

/**
 * The content security policy of an app's page: where its scripts, styles and
 * images may come from, and which addresses it may talk to. A sign-in is kept
 * in the browser's storage, so a script slipped into the page could read it;
 * this is what keeps such a script from running, or from sending it anywhere.
 *
 * It's written into the built page as a `<meta>` tag, so it works on any
 * static host and names the backend the build was made for. A tag can't say
 * who may frame the page: that stays a header of the host's
 * (`frame-ancestors 'self'`).
 */

const GOOGLE = 'https://accounts.google.com/gsi'

/**
 * @param {import('./csp.js').PolicyOptions & { api?: string, inline?: string[] }} [options]
 * @returns {string}
 */
export function policy({ api = '', inline = [], signIn = true, script = [], style = [], img = [], font = [], connect = [], frame = [], wasm = false } = {}) {
  const google = (/** @type {string} */ path) => (signIn ? [`${GOOGLE}/${path}`] : [])
  const directives = {
    'default-src': ["'self'"],
    // the page's own inline scripts, by what's in them: any other is refused
    'script-src': ["'self'", ...inline.map(hash), ...(wasm ? ["'wasm-unsafe-eval'"] : []), ...google('client'), ...script],
    // inline styles are let through: react components, diagrams and google's button all set them
    'style-src': ["'self'", "'unsafe-inline'", ...google('style'), ...style],
    // the sign-in bar shows the person's google picture
    'img-src': ["'self'", 'data:', 'blob:', ...(signIn ? ['https://*.googleusercontent.com'] : []), ...img],
    'font-src': ["'self'", 'data:', ...font],
    'connect-src': ["'self'", ...(api ? [new URL(api).origin] : []), ...google(''), ...connect],
    'frame-src': signIn || frame.length ? [...google(''), ...frame] : ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  }
  return Object.entries(directives).map(([name, sources]) => `${name} ${[...new Set(sources)].join(' ')}`).join('; ')
}

const hash = (/** @type {string} */ text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

/** What's in each inline script of a page, as the browser hashes it (line ends are always `\n` once parsed). */
function inlineScripts(/** @type {string} */ html) {
  const page = html.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n?/g, '\n')
  return [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, attributes]) => !/\ssrc\s*=/i.test(attributes)).map(([, , text]) => text)
}

/**
 * Writes the policy into the page `vite build` makes. The dev server's page is
 * left alone: it runs inline scripts of its own.
 *
 * @param {import('./csp.js').PolicyOptions} [options]
 * @returns {import('vite').Plugin}
 */
export function contentSecurityPolicy(options = {}) {
  let api = ''
  return {
    name: 'pomuku-content-security-policy',
    apply: 'build',
    configResolved(config) {
      api = config.env.VITE_API_URL ?? ''
    },
    transformIndexHtml: {
      // last, so that every inline script is in the page by now
      order: 'post',
      handler(html) {
        const tag = `<meta http-equiv="Content-Security-Policy" content="${policy({ ...options, api, inline: inlineScripts(html) })}" />`
        // before anything it applies to, but after the charset, which has to be in the page's first 1024 bytes
        const charset = /<meta\s+charset=[^>]*>/i
        return charset.test(html) ? html.replace(charset, (found) => `${found}\n    ${tag}`) : html.replace(/<head[^>]*>/i, (found) => `${found}\n    ${tag}`)
      },
    },
  }
}
