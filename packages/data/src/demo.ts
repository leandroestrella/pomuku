/**
 * A backend that lives in the page, for an app shown with sample data: no
 * server, no google, nothing kept. It answers the same table routes the real
 * one does, closely enough for the whole interface to be tried, changes
 * included. Passed to the client as its `fetch`.
 */
import type { Row } from './client.js'

type Fields = Record<string, unknown>

export interface DemoOptions {
  /** The sample rows of each table. An `id` is made up for a row without one. */
  tables: Record<string, Fields[]>
  /** What the app's own endpoints answer, by path: a value, or a function of the tables as they are now. */
  routes?: Record<string, Fields | ((tables: Record<string, (Row & Fields)[]>) => Fields)>
  now?: () => Date
}

export function demoFetch(options: DemoOptions): typeof fetch {
  const now = options.now ?? (() => new Date())
  let made = 0
  const tables: Record<string, (Row & Fields)[]> = Object.fromEntries(
    Object.entries(options.tables).map(([name, rows]) => [
      name,
      rows.map((row) => ({ id: `demo-${++made}`, rev: 1, updatedAt: now().toISOString(), ...structuredClone(row) }) as Row & Fields),
    ]),
  )
  const answer = (status: number, body: Fields) => Response.json(body, { status })
  const refuse = (status: number, error: string, details?: unknown) => answer(status, { ok: false, error, details })

  return async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const path = url.pathname.replace(/^.*\/api\/v1/, '')
    const [, name = '', id] = path.split('/').map(decodeURIComponent)

    if (path === '/sync/visit') return answer(200, { ok: true, ran: false })
    const route = options.routes?.[path]
    if (route !== undefined && request.method === 'GET') {
      return answer(200, { ok: true, ...structuredClone(typeof route === 'function' ? route(tables) : route) })
    }
    const rows = tables[name]
    if (!rows) return refuse(404, `no such endpoint: ${request.method} ${path}`)

    const index = id === undefined ? -1 : rows.findIndex((row) => row.id === id)
    const found = rows[index]
    if (id !== undefined && !found) return refuse(404, `no ${name} row with id ${id}`)

    if (request.method === 'GET') return answer(200, found ? { ok: true, row: found } : { ok: true, rows })
    const { rev, ...fields } = request.method === 'DELETE' ? { rev: url.searchParams.get('rev') ?? undefined } : ((await request.json()) as Fields)
    if (found && rev !== undefined && Number(rev) !== found.rev) return refuse(409, 'this row has changed since you opened it', { row: found })

    if (request.method === 'POST' && !found) {
      const row = { id: `demo-${++made}`, rev: 1, updatedAt: now().toISOString(), ...fields } as Row & Fields
      rows.push(row)
      return answer(201, { ok: true, row })
    }
    if (request.method === 'PATCH' && found) {
      const row = { ...found, ...fields, rev: found.rev + 1, updatedAt: now().toISOString() }
      rows[index] = row
      return answer(200, { ok: true, row })
    }
    if (request.method === 'DELETE' && found) {
      rows.splice(index, 1)
      return answer(200, { ok: true })
    }
    return refuse(404, `no such endpoint: ${request.method} ${path}`)
  }
}
