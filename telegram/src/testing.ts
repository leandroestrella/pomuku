/** The bot as tests run it: a real database, and a pretend telegram, model and apps. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { testD1 } from '@lndrstrll/pomuku-server/testing'
import { createBot } from './bot.ts'
import type { BotEnv } from './settings.ts'
import type { Message } from './telegram.ts'

export const ME = 111
const TOKEN = '1:bot-token'

export interface Sent { method: string; text: string; message: number; buttons: { text: string; callback_data: string }[]; reply: boolean }
export interface Asked { app: string; method: string; path: string; body: any; id: string | null; token: string | null }
type Answer = object | ((asked: Asked) => object)

/** `apps`: what each app answers, by `georgie GET /books`. A `status` in the answer makes it an http error; 'silent' is no answer. */
export async function testBot(apps: Record<string, Answer | 'silent'> = {}, forward?: (app: string, request: Request) => Promise<Response>) {
  const { binding, dispose } = await testD1()
  const migration = readFileSync(join(import.meta.dirname, '../migrations/0001_first_tables.sql'), 'utf8').replace(/^--.*$/gm, '')
  for (const statement of migration.split(';').map((one) => one.trim()).filter(Boolean)) await binding.prepare(statement).run()

  const sent: Sent[] = []
  const asked: Asked[] = []
  const model = { calls: [] as { name: string; args: object }[], text: '{}', down: false, asked: [] as any[] }
  const files: Record<string, Uint8Array> = {}
  let clock = new Date('2026-12-26T10:00:00Z')
  let next = 100

  const outside = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input)
    if (url.host === 'api.telegram.org') {
      const file = /^\/file\/bot[^/]+\/(.+)$/.exec(url.pathname)?.[1]
      if (file) return new Response(files[file] as Uint8Array<ArrayBuffer>)
      const method = url.pathname.split('/').pop()!
      const params = JSON.parse(String(init.body))
      if (method === 'getFile') {
        const found = files[params.file_id]
        return Response.json(found ? { ok: true, result: { file_path: params.file_id, file_size: found.length } } : { ok: false, description: 'gone' })
      }
      const message = params.message_id ?? next++
      if (params.text) {
        sent.push({ method, text: params.text, message, buttons: (params.reply_markup?.inline_keyboard ?? []).flat(), reply: params.reply_markup?.force_reply === true })
      }
      return Response.json({ ok: true, result: { message_id: message } })
    }
    if (url.host === 'generativelanguage.googleapis.com') {
      const body = JSON.parse(String(init.body))
      model.asked.push(body)
      if (model.down) return new Response('', { status: 503 })
      const parts = body.tools ? model.calls.map((functionCall) => ({ functionCall })) : [{ text: model.text }]
      return Response.json({ candidates: [{ content: { parts } }] })
    }
    const app = url.host.split('.')[0]!
    const headers = new Headers(init.headers)
    const one: Asked = {
      app, method: init.method ?? 'GET', path: url.pathname.replace('/api/v1', '') + url.search,
      body: init.body ? JSON.parse(String(init.body)) : undefined, id: headers.get('x-request-id'), token: headers.get('authorization'),
    }
    asked.push(one)
    if (forward) return forward(app, new Request(input, init))
    const answer = apps[`${app} ${one.method} ${one.path}`] ?? { status: 404, error: 'not found' }
    if (answer === 'silent') throw new TypeError('network')
    const { status = 200, ...body } = (typeof answer === 'function' ? answer(one) : answer) as { status?: number }
    return Response.json({ ok: status < 400, ...body }, { status })
  }) as typeof fetch

  const env: BotEnv = {
    DB: binding, TELEGRAM_TOKEN: TOKEN, GEMINI_API_KEY: 'model-key', TIME_ZONE: 'Europe/Rome',
    PEOPLE: JSON.stringify([{ telegram: ME, name: 'leandro', language: 'en', tokens: { georgie: 'pmt_g', linkulino: 'pmt_l', flax: 'pmt_f', cibetti: 'pmt_c' } }]),
    GEORGIE_URL: 'https://georgie.example/', LINKULINO_URL: 'https://linkulino.example', FLAX_URL: 'https://flax.example', CIBETTI_URL: 'https://cibetti.example',
  }
  let bot = createBot(env, { fetch: outside, now: () => clock })
  let updates = 1

  const last = () => sent.at(-1)!
  /** Writes to the bot; `calls` is what the model makes of it. */
  async function write(message: string | Partial<Message>, calls: [name: string, args: object][] = [], from = ME) {
    model.calls = calls.map(([name, args]) => ({ name, args }))
    const content = typeof message === 'string' ? { text: message } : message
    await bot.handle({ update_id: updates++, message: { message_id: next++, chat: { id: from, type: 'private' }, from: { id: from }, ...content } })
    return last()
  }
  /** Taps a button of a message: the last one unless told which. */
  async function tap(button: string, on: Sent = last(), from = ME) {
    const found = on.buttons.find((one) => one.text.includes(button))
    if (!found) throw new Error(`no button "${button}" on: ${on.text}`)
    await bot.handle({ update_id: updates++, callback_query: { id: 'tap', from: { id: from }, data: found.callback_data, message: { message_id: on.message } } })
    return last()
  }
  return {
    env, sent, asked, model, files, apps, write, tap, last, dispose, handle: (update: Parameters<typeof bot.handle>[0]) => bot.handle(update),
    /** What was written to the apps, reading left out. */
    written: () => asked.filter(({ method }) => method !== 'GET'),
    kept: async () => (await binding.prepare('SELECT * FROM proposals').all()).results,
    settings: (over: Partial<BotEnv>) => void (bot = createBot({ ...env, ...over }, { fetch: outside, now: () => clock })),
    later: (days: number) => void (clock = new Date(clock.getTime() + days * 86_400_000)),
  }
}
