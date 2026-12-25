import { Badge, Button, Card, CardDescription, CardTitle } from '@lndrstrll/pomuku-ui'
import { useTranslation } from 'react-i18next'
import { seeds } from './seeds'

/**
 * The family as a graph: pomuku, and a branch to each app's card. On a wide
 * screen the apps stand side by side below it; on a narrower one they go one
 * under the other, with the line running down their left (see index.css).
 */
export function Graph() {
  const { t } = useTranslation()
  return (
    <div className="mt-4 mb-6 flex flex-1 flex-col">
      <div className="bg-background relative z-10 flex size-42 shrink-0 flex-col items-center justify-center rounded-full border border-(--branch) leading-none font-semibold lg:mx-auto">
        <Animated src="/pomuku-animated.webp" still="/pomuku.webp" className="mb-1 size-28" />
        pomuku
      </div>
      <ul className="branches">
        {seeds.map((seed) => (
          <li key={seed.name}>
            <Seed {...seed} />
          </li>
        ))}
        <li className="next">
          <div className="text-muted-foreground flex min-h-18 flex-1 items-center justify-center rounded-xl border border-dashed border-(--branch) p-4 text-sm">
            {t('seeds.next')}
          </div>
        </li>
      </ul>
    </div>
  )
}

/** One app: its character, what it is, and the way in. */
function Seed({ name, repo, soon }: (typeof seeds)[number]) {
  const { t } = useTranslation()
  return (
    <Card className="min-w-0 flex-1 gap-3 px-4 lg:text-center">
      <div className="flex items-center gap-3 lg:flex-col">
        {/* the drawings are trimmed to their edges, so the same height makes them the same size; the widths differ */}
        <Animated src={`/seeds/${name}.webp`} still={`/seeds/still/${name}.webp`} className="h-18 w-24 lg:h-28 lg:w-38" />
        <div className="grid min-w-0 gap-1">
          <CardTitle className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:flex-col">
            {name}
            {soon && <Badge variant="secondary">{t('seeds.soon')}</Badge>}
          </CardTitle>
          <CardDescription>{t(`seeds.what.${name}`)}</CardDescription>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap gap-2 lg:justify-center">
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
      </div>
    </Card>
  )
}

/** A character, moving; still for a visitor who asks for less motion. */
function Animated({ src, still, className }: { src: string; still: string; className: string }) {
  return (
    <picture className="shrink-0">
      <source srcSet={still} media="(prefers-reduced-motion: reduce)" />
      <img src={src} alt="" draggable={false} className={`object-contain select-none ${className}`} />
    </picture>
  )
}
