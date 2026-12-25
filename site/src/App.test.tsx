// @vitest-environment happy-dom
import { createI18n, LANGUAGES } from '@lndrstrll/pomuku-i18n'
import { BusyProvider, MascotProvider } from '@lndrstrll/pomuku-ui'
import { cleanup, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import { repo, seeds } from './seeds'
import { strings } from './strings'

afterEach(cleanup)

const keys = (value: object, prefix = ''): string[] =>
  Object.entries(value).flatMap(([key, below]) => (typeof below === 'object' ? keys(below, `${prefix}${key}.`) : `${prefix}${key}`))

describe('the page', () => {
  it.each(LANGUAGES.map((language) => language.code))('says everything in %s, and links every app', (language) => {
    render(
      <I18nextProvider i18n={createI18n({ app: 'test', resources: strings, language })}>
        <MascotProvider images={{ still: '/pomuku.webp', footer: '/pomuku-footer.gif', large: '/pomuku.gif' }}>
          <BusyProvider>
            <App />
          </BusyProvider>
        </MascotProvider>
      </I18nextProvider>,
    )
    expect(document.documentElement.lang).toBe(language)
    expect(screen.getByText(strings[language].lead)).toBeTruthy()
    for (const seed of seeds) {
      const link = screen.getByRole('link', { name: `${strings[language].seeds.open}: ${seed.name}` })
      expect(link.getAttribute('href')).toBe(`https://${seed.name}.leandroestrella.com`)
      expect(link.getAttribute('target')).toBe('_blank')
      const code = screen.getByRole('link', { name: `${strings[language].seeds.code}: ${seed.name}` })
      expect(code.getAttribute('href')).toBe(seed.repo)
    }
    expect(screen.getByText(strings[language].seeds.next)).toBeTruthy()
    expect(screen.getByRole('link', { name: strings[language].nav.repo }).getAttribute('href')).toBe(repo)
    expect(screen.getAllByText(strings[language].seeds.soon)).toHaveLength(seeds.filter((seed) => seed.soon).length)
  })

  it('has the same words in every language', () => {
    expect(keys(strings.it)).toEqual(keys(strings.en))
    expect(keys(strings.es)).toEqual(keys(strings.en))
  })
})
