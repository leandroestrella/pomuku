/** pomuku's own repo, linked in the footer once it's public; null leaves the link out. */
export const repo: string | null = null

/**
 * The apps grown from pomuku. Each one's repo is linked once it's public;
 * `soon` marks an app that hasn't moved onto pomuku yet.
 */
export const seeds: { name: 'linkulino' | 'georgie' | 'flax' | 'cibetti'; repo: string | null; soon?: boolean }[] = [
  { name: 'linkulino', repo: 'https://github.com/leandroestrella/linkulino' },
  { name: 'georgie', repo: 'https://github.com/leandroestrella/georgie' },
  { name: 'flax', repo: null, soon: true },
  { name: 'cibetti', repo: null, soon: true },
]
