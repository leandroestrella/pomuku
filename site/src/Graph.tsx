import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
// the readmes are where the graph is written; the page shows the same one, in the visitor's language
import en from '../../README.md?raw'
import es from '../../README.es.md?raw'
import it from '../../README.it.md?raw'

const NARROW = '(max-width: 639px)'
const readmes: Record<string, string> = { en, it, es }

/** The graph in a readme, without its first line's dark theme: the page is light. */
export function graphIn(readme: string): string {
  const source = /```mermaid\n([\s\S]*?)```/.exec(readme)?.[1] ?? ''
  return source.replace(/%%\{[\s\S]*?\}%%/g, '').trim()
}

/** Whether the screen is a phone's width, kept up to date as it turns. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)
  useEffect(() => {
    const query = window.matchMedia(NARROW)
    const update = () => setNarrow(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}

/**
 * The family drawn as a graph, as on the apps' about pages. mermaid is heavy,
 * so it's fetched on its own, after the page. Nothing shows until it's drawn,
 * nor if it can't be: the cards below say the same.
 */
export function Graph() {
  const { i18n } = useTranslation()
  const graph = graphIn(readmes[i18n.resolvedLanguage ?? 'en'] ?? en)
  const narrow = useNarrow()
  const [svg, setSvg] = useState('')

  // side by side, the apps would shrink on a phone until nobody could read them: there they go one under the other
  const source = narrow ? graph.replace(/^flowchart TD/, 'flowchart LR') : graph

  useEffect(() => {
    let cancelled = false
    import('mermaid')
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict' })
        const drawn = await mermaid.render(`graph-${Math.random().toString(36).slice(2)}`, source)
        if (!cancelled) setSvg(drawn.svg)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [source])

  if (!svg) return null
  // mermaid's own drawing of this repo's readme: nothing a visitor typed reaches it
  return <div className="my-6 flex justify-center overflow-x-auto" dangerouslySetInnerHTML={{ __html: svg }} />
}
