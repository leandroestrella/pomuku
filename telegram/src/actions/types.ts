/**
 * What the bot can do in an app: a list of actions the model picks from. An
 * action never writes. It answers a question, asks one, or describes a change
 * that's made only once the person taps to go ahead.
 */
import type { App } from '../api.ts'
import type { JsonSchema } from '../model.ts'
import type { AppName, Language, Person } from '../settings.ts'
import type { Words } from '../words.ts'

/** What the person sent, for what an action needs word for word rather than as the model read it. */
export interface Asked {
  text: string
  /** The first link in it. */
  link: string
  /** Telegram's id of the photo sent with it. */
  photo: string
  /** The same photo in a size fit for a book's cover: lighter for the app to take in. */
  cover: string
  voice?: { file: string; type: string }
}

export interface Kit {
  app: App
  person: Person
  asked: Asked
  /** YYYY-MM-DD, where the household is. */
  today: string
  language: Language
  t: Words
  /** The id of the row tapped, when several fitted. */
  picked: string
  /** What this action noted down the last time it ran on the same request: a page already read, so it isn't read again. */
  memo: unknown
  /** Has the model read a text into the shape given. */
  read: (system: string, text: string, schema: JsonSchema) => Promise<Record<string, unknown>>
}

export interface Request { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown }

/** A change as it's kept until the tap: plain data, so that what was shown is exactly what's sent. */
export interface Change {
  app: AppName
  requests: Request[]
  /** Safe to send again after a lost answer: an addition the app knows by its request id, or a removal. */
  repeatable: boolean
  /** Sends the photo to this path once the first request has made its row; `{id}` stands for the row's id. */
  cover?: { path: string; photo: string }
  /** What it was about, for the last word on it. */
  about: string
}

/** A value of a proposal that can be changed on its own, by naming the argument it comes from. */
export interface Field {
  key: string
  label: string
  type: 'text' | 'number' | 'date'
  /** Values to choose from with a tap; another can always be written, unless `closed`. */
  options?: { label: string; value: string | number }[]
  closed?: boolean
  /** Asked when it's to be written, where the label alone wouldn't do. */
  question?: string
}

export type Verb = 'add' | 'change' | 'remove'

/** Texts are telegram's html, with whatever came from outside escaped. */
export type Outcome = { memo?: unknown } & (
  | { say: string }
  | { ask: string }
  | { choose: string; options: { id: string; label: string }[] }
  | { offer: string; verb: Verb; change: Change; fields?: Field[] }
)

export interface Action {
  name: string
  /** For the model. */
  description: string
  parameters: JsonSchema
  run: (args: Record<string, unknown>, kit: Kit) => Promise<Outcome>
}

export interface AppActions {
  name: AppName
  /** The app's actions, with its own words (categories, themes…) put in where the model has to choose one. */
  load: (app: App) => Promise<Action[]>
}
