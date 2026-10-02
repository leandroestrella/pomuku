/**
 * The app's own wiring: its backend, who's signed in, its tables and its
 * words. With no backend address it runs on sample data, kept in the page.
 */
import { createAuth } from '@lndrstrll/pomuku-auth'
import { createClient, demoFetch } from '@lndrstrll/pomuku-data'
import { createI18n, isLanguage } from '@lndrstrll/pomuku-i18n'
import type { Book, Note } from '../../src/schema'
import { strings } from './strings'

const apiUrl = import.meta.env.VITE_API_URL ?? ''
export const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
export const demo = apiUrl.length === 0

const sample = {
  books: [
    { id: 'ORW-198-1950', title: '1984', author: 'George Orwell', year: 1950, languages: ['English'], borrowed: true, loanDate: '2026-09-20' },
    { id: 'AUS-EMM-1815', title: 'Emma', author: 'Jane Austen', year: 1815, languages: ['English', 'Italian'], borrowed: false },
    { id: 'ECO-NOM-1980', title: 'Il nome della rosa', author: 'Umberto Eco', year: 1980, languages: ['Italian'], borrowed: false },
  ],
  notes: [{ bookId: 'ECO-NOM-1980', text: 'the copy with the coffee stain' }],
}

export const i18n = createI18n({ app: 'library', resources: strings })

export const client = createClient({
  baseUrl: demo ? 'https://demo.invalid' : apiUrl,
  app: 'library',
  ...(demo ? { fetch: demoFetch({ tables: sample }), storage: null } : {}),
})

export const auth = createAuth({
  client,
  app: 'library',
  demo: demo ? { name: 'sample reader' } : undefined,
  // the account's own language, unless a link asked for one with `?lng=`
  onLanguage: (language) => {
    if (isLanguage(language) && !new URLSearchParams(window.location.search).has('lng')) void i18n.changeLanguage(language)
  },
})

/** Public, and usable with no signal: a change made offline waits and is sent later. */
export const books = client.table<Book>('books', { offline: true })
/** Private to the people on the list, and kept on the device only while they're signed in. */
export const notes = client.table<Note>('notes', { scope: 'account' })
