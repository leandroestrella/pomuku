import { cibetti } from './cibetti.ts'
import { flax } from './flax.ts'
import { georgie } from './georgie.ts'
import { linkulino } from './linkulino.ts'
import type { AppActions } from './types.ts'

/** Every app the bot knows. A new one is a file of its actions, its name in settings.ts and its line in words.ts. */
export const ACTIONS: AppActions[] = [georgie, linkulino, flax, cibetti]
export type * from './types.ts'
