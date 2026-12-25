/** pomuku's own repo, linked in the footer. */
export const repo = 'https://github.com/leandroestrella/pomuku'

/**
 * The apps grown from pomuku, from the oldest to the newest. Each one's repo is linked once it's public;
 * `soon` marks an app that hasn't moved onto pomuku yet.
 */
export const seeds: { name: 'georgie' | 'linkulino' | 'flax' | 'cibetti'; repo: string | null; soon?: boolean }[] = [
  { name: 'georgie', repo: 'https://github.com/leandroestrella/georgie' },
  { name: 'linkulino', repo: 'https://github.com/leandroestrella/linkulino' },
  { name: 'flax', repo: null, soon: true },
  { name: 'cibetti', repo: null, soon: true },
]
