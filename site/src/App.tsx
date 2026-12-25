import { AppShell, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, FooterMascot, LanguageSwitcher, Mascot, NavGlyph } from '@lndrstrll/pomuku-ui'
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Graph } from './Graph'
import { repo, seeds } from './seeds'

/** The page: laid out on the shell its apps use, so that the family looks like one. */
export function App() {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? 'en'
  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  return (
    <AppShell
      brand={
        <a href="/" className="min-w-0">
          <p className="truncate text-lg leading-none font-semibold tracking-tight sm:text-xl">pomuku</p>
          <p className="text-muted-foreground hidden text-xs sm:block">{t('tagline')}</p>
        </a>
      }
      nav={
        <>
          <LanguageSwitcher />
          <NavGlyph label={t('nav.privacy')}>
            <a href={`https://leandroestrella.com/${language === 'it' ? 'privacy-it' : 'privacy'}.html`} target="_blank" rel="noreferrer">
              🛡️
            </a>
          </NavGlyph>
        </>
      }
      footer={{
        left: (
          <>
            <a
              href="https://www.leandroestrella.com/"
              target="_blank"
              rel="noreferrer"
              aria-label={t('nav.portfolio')}
              title={t('nav.portfolio')}
              className="opacity-70 transition-opacity hover:opacity-100"
            >
              <img src="https://www.leandroestrella.com/favicon.ico" alt="" className="size-6 rounded-sm" />
            </a>
            <a
              href={repo}
              target="_blank"
              rel="noreferrer"
              aria-label={t('nav.repo')}
              title={t('nav.repo')}
              className="text-muted-foreground hover:text-foreground opacity-80 transition hover:opacity-100"
            >
              <GitHubMark />
            </a>
          </>
        ),
        center: (
          <FooterMascot label="pomuku">
            <a href="/">
              <Mascot footer className="w-8 sm:w-10" />
            </a>
          </FooterMascot>
        ),
      }}
    >
      <div className="w-full">
        <Animated src="/pomuku.gif" still="/pomuku.webp" className="size-32" />
        <h1 className="mt-6 mb-3 text-3xl font-semibold tracking-tight">pomuku</h1>
        <p className="my-4 leading-relaxed">{t('lead')}</p>
        <p className="my-4 leading-relaxed">{t('name')}</p>

        <Heading>{t('idea.title')}</Heading>
        <Graph />
        <p className="my-4 leading-relaxed">{t('idea.genes')}</p>
        <p className="my-4 leading-relaxed">{t('idea.skin')}</p>

        <Heading>{t('seeds.title')}</Heading>
        <ul className="my-4 grid gap-3 sm:grid-cols-2">
          {seeds.map((seed) => (
            <li key={seed.name}>
              <Seed {...seed} />
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground my-4 text-sm">{t('seeds.selfHost')}</p>
      </div>
    </AppShell>
  )
}

/** A section's title, as on the apps' about pages. */
function Heading({ children }: { children: ReactNode }) {
  return <h2 className="mt-10 mb-3 border-b pb-1.5 text-xl font-semibold tracking-tight">{children}</h2>
}

/** One app: its mascot, what it is, and the way in. */
function Seed({ name, repo, soon }: (typeof seeds)[number]) {
  const { t } = useTranslation()
  return (
    <Card className="h-full">
      <CardHeader className="flex items-center gap-3">
        <Animated src={`/seeds/${name}.webp`} still={`/seeds/still/${name}.webp`} className="size-24 shrink-0" />
        <div className="grid min-w-0 gap-1">
          <CardTitle className="flex flex-wrap items-center gap-2">
            {name}
            {soon && <Badge variant="secondary">{t('seeds.soon')}</Badge>}
          </CardTitle>
          <CardDescription>{t(`seeds.what.${name}`)}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="mt-auto flex flex-wrap gap-2">
        {/* the name in the label, since four links reading "open the app" say little on their own */}
        <Button asChild size="sm">
          <a href={`https://${name}.leandroestrella.com`} target="_blank" rel="noreferrer" aria-label={`${t('seeds.open')}: ${name}`}>
            {t('seeds.open')}
          </a>
        </Button>
        {repo && (
          <Button asChild size="sm" variant="outline">
            <a href={repo} target="_blank" rel="noreferrer" aria-label={`${t('seeds.code')}: ${name}`}>
              {t('seeds.code')}
            </a>
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

/** A character, moving; still for a visitor who asks for less motion. */
function Animated({ src, still, className }: { src: string; still: string; className: string }) {
  return (
    <picture>
      <source srcSet={still} media="(prefers-reduced-motion: reduce)" />
      <img src={src} alt="" draggable={false} className={`object-contain select-none ${className}`} />
    </picture>
  )
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-6 fill-current">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}
