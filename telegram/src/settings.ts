/**
 * The bot's settings: which apps there are, and who may use the bot. Each
 * person has an access token of their own for each app, so an app's history
 * says who made a change, and one person can be let go without the others.
 */
export const APPS = ['georgie', 'linkulino', 'flax', 'cibetti'] as const
export type AppName = (typeof APPS)[number]

export const LANGUAGES = ['en', 'it', 'es'] as const
export type Language = (typeof LANGUAGES)[number]

export interface BotEnv {
  DB: D1Database
  TELEGRAM_TOKEN?: string
  GEMINI_API_KEY?: string
  GEMINI_MODEL?: string
  /** Who may use the bot: a json list of `Person`. */
  PEOPLE?: string
  GEORGIE_URL?: string
  LINKULINO_URL?: string
  FLAX_URL?: string
  CIBETTI_URL?: string
  /** Decides what day it is; UTC when empty. */
  TIME_ZONE?: string
}

export interface Person {
  /** Their telegram id: a number, not the @name. */
  telegram: number
  /** Their name as the apps have it: who paid, whose book it is. */
  name: string
  /** The language the bot answers in; telegram's own when left out. */
  language?: Language
  /** An access token (`pmt_…`, with the write scope) for each app they may use. */
  tokens: Partial<Record<AppName, string>>
}

/** The people listed (nobody while PEOPLE isn't set, as when setting up), or an error that says what's wrong without repeating any of it: the list holds tokens. */
export function peopleOf(json: string | undefined): Person[] {
  if (!json?.trim()) return []
  let list: unknown
  try {
    list = JSON.parse(json)
  } catch {
    throw new Error('PEOPLE is not json')
  }
  if (!Array.isArray(list)) throw new Error('PEOPLE must be a list')
  return list.map((entry: Partial<Person> | null, i) => {
    const at = `PEOPLE, entry ${i + 1}`
    if (!entry || !Number.isSafeInteger(entry.telegram)) throw new Error(`${at}: telegram must be a number`)
    if (typeof entry.name !== 'string' || !entry.name.trim()) throw new Error(`${at}: name is required`)
    if (entry.language !== undefined && !LANGUAGES.includes(entry.language)) throw new Error(`${at}: language must be one of ${LANGUAGES.join(', ')}`)
    const tokens = entry.tokens ?? {}
    for (const [app, token] of Object.entries(tokens)) {
      if (!APPS.includes(app as AppName)) throw new Error(`${at}: tokens names an app the bot doesn't know`)
      if (typeof token !== 'string' || !token.startsWith('pmt_')) throw new Error(`${at}: the token for ${app} is not an access token`)
    }
    return { telegram: entry.telegram!, name: entry.name.trim(), language: entry.language, tokens }
  })
}

/** Where an app's api is, or null when the bot isn't told of it. */
export function urlOf(env: BotEnv, app: AppName): string | null {
  const url = { georgie: env.GEORGIE_URL, linkulino: env.LINKULINO_URL, flax: env.FLAX_URL, cibetti: env.CIBETTI_URL }[app]
  return url?.trim().replace(/\/+$/, '') || null
}
