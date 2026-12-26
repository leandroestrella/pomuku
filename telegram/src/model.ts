/**
 * The model that works out what a message asks for: google's gemini, through a
 * key from google ai studio. It's told what the bot can do as functions, and
 * answers which to call and with what. It never sees an app's rows.
 */
export type JsonSchema = Record<string, unknown>
export interface ModelFunction { name: string; description: string; parameters: JsonSchema }
export interface Call { name: string; args: Record<string, unknown> }
export type Part = { text: string } | { inlineData: { mimeType: string; data: string } }

/** Google's free tier is flash only, and its model names change often: GEMINI_MODEL goes before these. */
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest']
const WAIT_MS = 20_000

export class ModelError extends Error {}

interface Answer {
  candidates?: { content?: { parts?: { text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }[] } }[]
}
type AnswerPart = NonNullable<NonNullable<NonNullable<Answer['candidates']>[number]['content']>['parts']>[number]

/** Bytes as base64, natively where the runtime can. */
export function base64(bytes: Uint8Array): string {
  const native = (bytes as { toBase64?: () => string }).toBase64
  if (native) return native.call(bytes)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** What kind of image the bytes are: telegram doesn't say for a photo, and a file's name may lie. */
export function imageType(bytes: Uint8Array): string {
  const start = String.fromCharCode(...bytes.subarray(0, 12))
  if (start.startsWith('\x89PNG')) return 'image/png'
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp'
  return start.slice(4, 8) === 'ftyp' ? 'image/heic' : 'image/jpeg'
}

export function gemini(key: string | undefined, first: string | undefined, request: typeof fetch) {
  /** Asks each model in turn until one gives an answer `read` can use: a busy, missing or silent one is passed over. */
  async function ask<T>(body: unknown, read: (parts: AnswerPart[]) => T | null): Promise<T> {
    if (!key) throw new ModelError('GEMINI_API_KEY is not set')
    let last = ''
    for (const model of new Set([first?.trim() || MODELS[0]!, ...MODELS])) {
      const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(WAIT_MS),
      }).catch(() => null)
      const answer = response?.ok ? ((await response.json().catch(() => null)) as Answer | null) : null
      const made = answer ? read(answer.candidates?.[0]?.content?.parts ?? []) : null
      if (made !== null) return made
      last = `${model}: ${response ? `HTTP ${response.status}` : 'no answer'}`
      console.error(`gemini ${last}`)
      // a mistake in the request or the key: another model would say the same
      if (response && !response.ok && response.status !== 404 && response.status !== 429 && response.status < 500) break
    }
    throw new ModelError(last)
  }

  return {
    /** Which functions a message calls for: at least one, as `ask` is among them. */
    calls: (system: string, parts: Part[], functions: ModelFunction[]): Promise<Call[]> =>
      ask(
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts }],
          tools: [{ functionDeclarations: functions }],
          toolConfig: { functionCallingConfig: { mode: 'ANY' } },
          generationConfig: { temperature: 0.2 },
        },
        (answered) => {
          const known = answered.flatMap(({ functionCall: call }) =>
            call && functions.some((one) => one.name === call.name) ? [{ name: call.name, args: call.args ?? {} }] : [])
          return known.length ? known : null
        },
      ),
    /** What a text says, in the shape asked for. */
    read: (system: string, text: string, schema: JsonSchema): Promise<Record<string, unknown>> =>
      ask(
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.2 },
        },
        (answered) => {
          try {
            const value: unknown = JSON.parse(answered.map((part) => part.text ?? '').join(''))
            return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
          } catch {
            return null
          }
        },
      ),
  }
}

export type Model = ReturnType<typeof gemini>
