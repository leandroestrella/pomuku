import path from 'node:path'

/**
 * The vitest settings every app's web tests share. The backend's address and
 * the sign-in client id are forced empty, so that tests never read a
 * developer's `.env.local` and reach a real backend; a test that wants one
 * says so itself.
 *
 * @param {object} [options]
 * @param {string} [options.root] the web app's folder; where vitest is run from when left out
 * @returns {import('vitest/config').ViteUserConfig}
 */
export function pomukuVitest({ root = process.cwd() } = {}) {
  return {
    resolve: { alias: { '@': path.resolve(root, 'src') } },
    test: {
      environment: 'node',
      env: { VITE_API_URL: '', VITE_GOOGLE_CLIENT_ID: '' },
    },
  }
}
