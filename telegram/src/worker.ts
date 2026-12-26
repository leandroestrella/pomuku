/**
 * The bot's worker. Telegram sends every message written to the bot to
 * `POST /telegram`, with a secret only it and this worker know.
 */
import { createBot } from './bot.ts'
import type { BotEnv } from './settings.ts'
import { same, webhookSecret, type Update } from './telegram.ts'

const MAX_BYTES = 1024 * 1024
const say = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

// kept between requests, for the apps' words it remembers
let bot: ReturnType<typeof createBot> | null = null

export default {
  async fetch(request, env, context) {
    const { pathname } = new URL(request.url)
    if (request.method === 'GET' && pathname === '/health') return say(200, { ok: true, app: 'telegram' })
    if (request.method !== 'POST' || pathname !== '/telegram') return say(404, { ok: false })
    if (!env.TELEGRAM_TOKEN) return say(503, { ok: false, error: 'TELEGRAM_TOKEN is not set' })
    if (!same(request.headers.get('x-telegram-bot-api-secret-token') ?? '', await webhookSecret(env.TELEGRAM_TOKEN))) return say(403, { ok: false })
    if (Number(request.headers.get('content-length')) > MAX_BYTES) return say(413, { ok: false })
    const update = (await request.json().catch(() => null)) as Update | null
    if (!update || !Number.isSafeInteger(update.update_id)) return say(400, { ok: false })

    // telegram is answered 200 whatever happens: it would only send the same thing again
    const work = (async () => {
      bot ??= createBot(env)
      await bot.handle(update)
    })().catch((error) => console.error('an update failed:', error))
    // the answer waits for the work, since work left for after it is cut off at 30 seconds;
    // and the work is held on to, in case telegram hangs up first
    context.waitUntil(work)
    await work
    return say(200, { ok: true })
  },
} satisfies ExportedHandler<BotEnv>
