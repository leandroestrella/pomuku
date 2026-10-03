/**
 * The apps' translations, set up once: i18next in english, italiano and
 * español, with the strings every app shares (loading, sign-in, saving)
 * already in, and the app's own laid over them.
 */
import i18next, { type i18n } from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import { en, type SharedStrings } from './locales/en.js'
import { es } from './locales/es.js'
import { it } from './locales/it.js'

/** The languages the apps ship in, with the flag shown in the switcher. */
export const LANGUAGES = [
  { code: 'en', label: 'english', flag: '🇬🇧' },
  { code: 'it', label: 'italiano', flag: '🇮🇹' },
  { code: 'es', label: 'español', flag: '🇪🇸' },
] as const

export type LanguageCode = (typeof LANGUAGES)[number]['code']
export type Strings = { [key: string]: string | Strings }

export const shared: Record<LanguageCode, SharedStrings> = { en, it, es }

/** `over` laid on `under`, key by key: an app rewords a shared string by giving the same key. */
export function layered(under: Strings, over: Strings): Strings {
  const result: Strings = { ...under }
  for (const [key, value] of Object.entries(over)) {
    const below = result[key]
    result[key] = typeof value === 'object' && typeof below === 'object' ? layered(below, value) : value
  }
  return result
}

export const isLanguage = (code: unknown): code is LanguageCode => LANGUAGES.some((language) => language.code === code)

export interface I18nOptions {
  /** The app's name: its saved language choice is filed under it. */
  app: string
  /** The app's own strings, per language. */
  resources: Record<LanguageCode, Strings>
  /** Left out in a browser. Tests and servers, where there's nothing to detect from, pass the language to start in. */
  language?: LanguageCode
}

/**
 * An i18next instance for the app. The language is, in order: `?lng=` in the
 * address (so a link can be shared in a language), the choice saved on this
 * device, the browser's own. `it-IT` counts as `it`.
 */
export function createI18n(options: I18nOptions): i18n {
  const instance = i18next.createInstance()
  if (!options.language) instance.use(LanguageDetector)
  void instance.use(initReactI18next).init({
    resources: Object.fromEntries(LANGUAGES.map(({ code }) => [code, { translation: layered(shared[code], options.resources[code]) }])),
    lng: options.language,
    fallbackLng: 'en',
    supportedLngs: LANGUAGES.map((language) => language.code),
    load: 'languageOnly',
    detection: {
      order: ['querystring', 'localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupQuerystring: 'lng',
      lookupLocalStorage: `${options.app}.lang`,
    },
    interpolation: { escapeValue: false },
  })
  return instance
}

export type { SharedStrings }
