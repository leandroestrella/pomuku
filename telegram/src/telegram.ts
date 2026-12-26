/** The part of telegram's bot api the bot uses, and what telegram sends it. */
export interface Sender { id: number; language_code?: string }
export interface FileRef { file_id: string; file_size?: number; mime_type?: string; width?: number; height?: number }
export interface Message {
  message_id: number
  from?: Sender
  chat: { id: number; type: string }
  text?: string
  caption?: string
  entities?: { type: string; url?: string }[]
  caption_entities?: { type: string; url?: string }[]
  /** The same photo in several sizes, smallest first. */
  photo?: FileRef[]
  document?: FileRef
  voice?: FileRef
  audio?: FileRef
  reply_to_message?: { message_id: number }
}
export interface Update {
  update_id: number
  message?: Message
  callback_query?: { id: string; from: Sender; data?: string; message?: { message_id: number } }
}

export interface Button { text: string; callback_data: string }

const API = 'https://api.telegram.org'

/** The words of a message, safe inside telegram's html. */
export const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Telegram refuses a message over 4096 characters. */
const cut = (html: string) => (html.length > 4000 ? `${html.slice(0, 4000).replace(/<[^>]*$|&[^;]*$/, '')}…` : html)

export function telegram(token: string, request: typeof fetch) {
  /** What the method answered, or null when it failed, which is logged: nobody is left to tell. */
  async function call<T>(method: string, params: Record<string, unknown>): Promise<T | null> {
    try {
      const response = await request(`${API}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(15_000),
      })
      const answer = (await response.json()) as { ok: boolean; result?: T; description?: string }
      if (answer.ok) return answer.result ?? null
      console.error(`telegram ${method}: ${answer.description}`)
    } catch (error) {
      // the address holds the token, so only the kind of failure is logged
      console.error(`telegram ${method}: ${(error as Error).name}`)
    }
    return null
  }

  const shown = (html: string, buttons: Button[][], reply: boolean) => ({
    text: cut(html),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : reply ? { reply_markup: { force_reply: true } } : {}),
  })

  return {
    /** Sends a message and answers its id. `reply` opens the answer field on it, for a question. */
    send: async (chat: number, html: string, options: { buttons?: Button[][]; reply?: boolean } = {}) =>
      (await call<{ message_id: number }>('sendMessage', { chat_id: chat, ...shown(html, options.buttons ?? [], options.reply ?? false) }))?.message_id ?? null,
    edit: (chat: number, message: number, html: string, buttons: Button[][] = []) =>
      call('editMessageText', { chat_id: chat, message_id: message, ...shown(html, buttons, false) }),
    typing: (chat: number) => call('sendChatAction', { chat_id: chat, action: 'typing' }),
    /** Tells telegram a tap was heard, so the button stops waiting. */
    heard: (tap: string) => call('answerCallbackQuery', { callback_query_id: tap }),
    /** A file sent to the bot, or null when it's too large or gone. */
    file: async (id: string, most: number): Promise<Uint8Array | null> => {
      const file = await call<{ file_path?: string; file_size?: number }>('getFile', { file_id: id })
      if (!file?.file_path || (file.file_size ?? 0) > most) return null
      const response = await request(`${API}/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
      if (!response?.ok) return null
      const bytes = new Uint8Array(await response.arrayBuffer())
      return bytes.length <= most ? bytes : null
    },
  }
}

export type Telegram = ReturnType<typeof telegram>

/** What telegram sends with every delivery, drawn from the bot's token, so there's no second secret to keep. */
export async function webhookSecret(token: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('telegram webhook'))
  return [...new Uint8Array(signed)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Compares two secrets in a time that doesn't tell how much of them is alike. */
export function same(a: string, b: string): boolean {
  let different = a.length ^ b.length
  for (let i = 0; i < a.length; i++) different |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1))
  return different === 0
}
