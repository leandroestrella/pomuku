import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { contentSecurityPolicy } from './csp.js'

/**
 * The vite settings every app's web build shares: react, tailwind, and `@`
 * for the app's own `src`, and a content security policy in the built page.
 * Spread into the app's config, which adds whatever is its own.
 *
 * @param {object} [options]
 * @param {string} [options.root] the web app's folder; where vite is run from when left out
 * @param {boolean} [options.readParent] lets the dev server read the folder above, for an
 *   about page that shows the repo's readme
 * @param {import('./csp.js').PolicyOptions | false} [options.csp] what the page loads from
 *   elsewhere (see csp.js); false for no policy at all
 * @returns {import('vite').UserConfig}
 */
export function pomukuVite({ root = process.cwd(), readParent = false, csp = {} } = {}) {
  return {
    plugins: [react(), tailwindcss(), ...(csp ? [contentSecurityPolicy(csp)] : [])],
    resolve: { alias: { '@': path.resolve(root, 'src') } },
    server: readParent ? { fs: { allow: [path.resolve(root, '..')] } } : {},
  }
}
