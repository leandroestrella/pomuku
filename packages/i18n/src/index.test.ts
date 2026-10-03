import { describe, expect, it } from 'vitest'
import { createI18n, isLanguage, LANGUAGES, layered, shared } from './index.js'

const keysOf = (strings: object, prefix = ''): string[] =>
  Object.entries(strings).flatMap(([key, value]) => (typeof value === 'object' ? keysOf(value, `${prefix}${key}.`) : [`${prefix}${key}`]))

describe('the shared strings', () => {
  it('have the same keys in every language, and none left empty', () => {
    for (const { code } of LANGUAGES) {
      expect(keysOf(shared[code]), code).toEqual(keysOf(shared.en))
      expect(keysOf(shared[code]).filter((key) => !key.split('.').reduce<any>((at, part) => at[part], shared[code])), code).toEqual([])
    }
  })

  it('keep the same placeholders in every language', () => {
    const placeholders = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
    for (const key of keysOf(shared.en)) {
      const text = (code: 'en' | 'it' | 'es') => key.split('.').reduce<any>((at, part) => at[part], shared[code]) as string
      expect(placeholders(text('it')), key).toEqual(placeholders(text('en')))
      expect(placeholders(text('es')), key).toEqual(placeholders(text('en')))
    }
  })
})

describe('createI18n', () => {
  const resources = {
    en: { app: { name: 'library' }, common: { loadFailed: "couldn't reach the library." } },
    it: { app: { name: 'biblioteca' } },
    es: { app: { name: 'biblioteca' } },
  }

  it("lays the app's strings over the shared ones, so an app can reword any of them", () => {
    const i18n = createI18n({ app: 'library', resources, language: 'en' })
    expect(i18n.t('app.name')).toBe('library')
    expect(i18n.t('common.loadFailed')).toBe("couldn't reach the library.")
    expect(i18n.t('common.retry')).toBe('try again')
  })

  it('speaks each language, counts in it, and falls back to english for a string only english has', async () => {
    const i18n = createI18n({ app: 'library', resources: { ...resources, en: { ...resources.en, only: 'english only' } }, language: 'it' })
    expect(i18n.t('auth.signIn')).toBe('accedi')
    expect(i18n.t('data.pending', { count: 1 })).toBe('1 modifica non ancora inviata')
    expect(i18n.t('data.pending', { count: 3 })).toBe('3 modifiche non ancora inviate')
    expect(i18n.t('only')).toBe('english only')
    await i18n.changeLanguage('es')
    expect(i18n.t('auth.signIn')).toBe('iniciar sesión')
  })

  it('gives each app its own instance', () => {
    const one = createI18n({ app: 'one', resources, language: 'en' })
    const two = createI18n({ app: 'two', resources: { ...resources, en: { app: { name: 'other' } } }, language: 'en' })
    expect([one.t('app.name'), two.t('app.name')]).toEqual(['library', 'other'])
  })
})

it('layers nested strings without touching either side', () => {
  const under = { a: { b: '1', c: '2' }, d: '3' }
  expect(layered(under, { a: { c: 'two' }, e: '5' })).toEqual({ a: { b: '1', c: 'two' }, d: '3', e: '5' })
  expect(under.a.c).toBe('2')
})

it('knows which language codes it speaks', () => {
  expect([isLanguage('it'), isLanguage('fr'), isLanguage(undefined)]).toEqual([true, false, false])
})
