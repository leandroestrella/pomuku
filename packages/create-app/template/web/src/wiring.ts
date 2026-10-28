/**
 * The app's own wiring: its backend, who's signed in, its tables and its
 * words. With no backend address it runs on sample data, kept in the page.
 */
import { createAuth } from '@lndrstrll/pomuku-auth'
import { createClient } from '@lndrstrll/pomuku-data'
import { createI18n, isLanguage } from '@lndrstrll/pomuku-i18n'
import type { Item } from '../../server/src/schema'
import { demoBackend } from './demo'
import { strings } from './strings'

const apiUrl = import.meta.env.VITE_API_URL ?? ''
export const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
export const demo = apiUrl.length === 0

export const i18n = createI18n({ app: '{{app}}', resources: strings })

export const client = createClient({
  baseUrl: demo ? 'https://demo.invalid' : apiUrl,
  app: '{{app}}',
  ...(demo ? { fetch: demoBackend(), storage: null } : {}),
})

export const auth = createAuth({
  client,
  app: '{{app}}',
  demo: demo ? { name: 'sample person' } : undefined,
  // the account's own language, unless a link asked for one with `?lng=`
  onLanguage: (language) => {
    if (isLanguage(language) && !new URLSearchParams(window.location.search).has('lng')) void i18n.changeLanguage(language)
  },
})

/** Private to the people on the Users tab; usable with no signal, as a change made offline waits and is sent later. */
export const items = client.table<Item>('items', { scope: 'account', offline: true })
