import { LANGUAGES, type LanguageCode } from '@lndrstrll/pomuku-i18n'
import { useTranslation } from 'react-i18next'
import { Button } from './components/button.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/dropdown-menu.js'

/**
 * A flag menu to change the language. The choice is kept on the device; pass
 * `onChange` to keep it somewhere else too, such as on the person's account.
 */
export function LanguageSwitcher({ onChange }: { onChange?: (language: LanguageCode) => void }) {
  const { t, i18n } = useTranslation()
  const current = LANGUAGES.find((language) => language.code === i18n.resolvedLanguage) ?? LANGUAGES[0]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('nav.language')}>
          <span className="text-lg leading-none">{current.flag}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {LANGUAGES.map((language) => (
          <DropdownMenuItem
            key={language.code}
            onClick={() => {
              void i18n.changeLanguage(language.code)
              onChange?.(language.code)
            }}
            className={language.code === current.code ? 'font-semibold' : undefined}
          >
            <span className="mr-2">{language.flag}</span>
            {language.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
