import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

/**
 * The vite settings every app's web build shares: react, tailwind, and `@`
 * for the app's own `src`. Spread into the app's config, which adds whatever
 * is its own.
 *
 * @param {object} [options]
 * @param {string} [options.root] the web app's folder; where vite is run from when left out
 * @param {boolean} [options.readParent] lets the dev server read the folder above, for an
 *   about page that shows the repo's readme
 * @returns {import('vite').UserConfig}
 */
export function pomukuVite({ root = process.cwd(), readParent = false } = {}) {
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': path.resolve(root, 'src') } },
    server: readParent ? { fs: { allow: [path.resolve(root, '..')] } } : {},
  }
}
