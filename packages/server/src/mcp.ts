/**
 * The app's tables as tools for an ai assistant, over the model context
 * protocol. Each request gets a server of its own, holding nothing between
 * requests, and sees only the tools whoever is asking may use: a read token
 * gets each table's list and get, a write token its create, update and
 * delete too. The users table isn't offered: it names people by email, and
 * is kept for signed-in admins.
 *
 * Every tool does what the matching rest route does, through the same
 * store, so a write is checked, logged in history under the token's name and
 * pushed to the sheet alike. Lists come a page at a time, so that no call
 * reads a whole large table inside the 10 ms of cpu a request gets.
 */
import { McpServer, type CallToolResult, type StandardSchemaWithJSON } from '@modelcontextprotocol/server'
import { createSchema, PAGE_LIMIT, patchSchema, whereSchema, type JsonSchema } from './describe.js'
import { ApiError, type Store } from './rows.js'
import type { Access, Schema, Table } from './schema.js'

export interface McpKit {
  name: string
  version?: string
  schema: Schema
  /** Whether whoever is asking may read or write at this level, as far as their role or scope goes. */
  may: (level: Access, action: 'read' | 'write') => boolean
  /** Refuses, as the rest routes do, what they may not do: including a write over the token's daily limit. */
  allow: (level: Access, action: 'read' | 'write') => void
  store: (table: Table) => Store<Table>
  history: { access: Exclude<Access, 'public'>; read: (limit: number, before?: number) => Promise<unknown[]> }
}

type Args = Record<string, unknown>

/**
 * A tool's arguments, described by json schema. The checking that matters
 * is the store's, the same a rest request gets, so here only the shape is.
 */
function described(schema: JsonSchema): StandardSchemaWithJSON<Args> {
  return {
    '~standard': {
      version: 1,
      vendor: 'pomuku',
      validate: (value) =>
        value !== null && typeof value === 'object' && !Array.isArray(value)
          ? { value: value as Args }
          : value === undefined
            ? { value: {} }
            : { issues: [{ message: 'the arguments must be an object' }] },
      jsonSchema: { input: () => schema, output: () => schema },
    },
  }
}

const answer = (value: Record<string, unknown>): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
  structuredContent: value,
})

/** What went wrong, told to the assistant as a tool's error rather than a broken call, so it can put it right. */
function refusal(error: unknown): CallToolResult {
  if (!(error instanceof ApiError)) throw error
  const details = error.details === undefined ? '' : ` ${JSON.stringify(error.details)}`
  return { isError: true, content: [{ type: 'text', text: `${error.status}: ${error.message}${details}` }] }
}

const run = (work: (args: Args) => Promise<CallToolResult>) => async (args: Args) => {
  try {
    return await work(args ?? {})
  } catch (error) {
    return refusal(error)
  }
}

function pageArgs(args: Args) {
  const limit = args.limit === undefined ? PAGE_LIMIT.default : Number(args.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_LIMIT.max) throw new ApiError(422, `limit must be a whole number from 1 to ${PAGE_LIMIT.max}`)
  if (args.after !== undefined && typeof args.after !== 'string') throw new ApiError(422, 'after must be the next of the page before')
  const where = args.where
  if (where !== undefined && (where === null || typeof where !== 'object' || Array.isArray(where))) throw new ApiError(422, 'where must be an object of fields')
  return { limit, after: args.after as string | undefined, where: where as Args | undefined }
}

function idOf(args: Args): string {
  if (typeof args.id !== 'string' || !args.id) throw new ApiError(422, 'id is required')
  return args.id
}

function revArg(args: Args): number | undefined {
  if (args.rev === undefined || args.rev === null) return undefined
  if (!Number.isInteger(args.rev)) throw new ApiError(422, 'rev must be a whole number')
  return args.rev as number
}

const ID = { type: 'string', description: 'the row id' }

function tableTools(server: McpServer, kit: McpKit, table: Table) {
  const where = `the sheet's "${table.tab}" tab`
  if (kit.may(table.read, 'read')) {
    server.registerTool(
      `${table.name}_list`,
      {
        title: `List ${table.name}`,
        description:
          `Rows of ${table.name} (${where}), in id order, a page at a time: at most \`limit\` (${PAGE_LIMIT.default} unless given, ${PAGE_LIMIT.max} at most). ` +
          'When the answer has a `next`, pass it as `after` for the following page. `where` keeps only the rows whose fields equal the values given.',
        inputSchema: described({
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: PAGE_LIMIT.max },
            after: { type: 'string', description: 'the `next` of the page before' },
            where: whereSchema(table),
          },
          additionalProperties: false,
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run(async (args) => {
        kit.allow(table.read, 'read')
        const page = await kit.store(table).page(pageArgs(args))
        return answer({ rows: page.rows, next: page.next })
      }),
    )
    server.registerTool(
      `${table.name}_get`,
      {
        title: `Get a row of ${table.name}`,
        description: `One row of ${table.name} (${where}), by its id.`,
        inputSchema: described({ type: 'object', properties: { id: ID }, required: ['id'], additionalProperties: false }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run(async (args) => {
        kit.allow(table.read, 'read')
        const row = await kit.store(table).get(idOf(args))
        if (!row) throw new ApiError(404, `no ${table.name} row with id ${args.id}`)
        return answer({ row })
      }),
    )
  }

  if (!kit.may(table.write, 'write')) return
  server.registerTool(
    `${table.name}_create`,
    {
      title: `Add a row to ${table.name}`,
      description: `Adds a row to ${table.name} (${where}) with the fields given; its id is minted. Answers with the row as saved.`,
      inputSchema: described(createSchema(table)),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    run(async (args) => {
      kit.allow(table.write, 'write')
      return answer({ row: await kit.store(table).create(args) })
    }),
  )
  const patch = patchSchema(table)
  server.registerTool(
    `${table.name}_update`,
    {
      title: `Change a row of ${table.name}`,
      description:
        `Changes the fields given of a row of ${table.name}, leaving the others as they are. ` +
        'With `rev` (from the row as read), the change is refused if the row was saved since.',
      inputSchema: described({ ...patch, properties: { id: ID, ...(patch.properties as JsonSchema) }, required: ['id'] }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    run(async (args) => {
      kit.allow(table.write, 'write')
      const { id, rev, ...fields } = args
      return answer({ row: await kit.store(table).update(idOf({ id }), fields, revArg({ rev })) })
    }),
  )
  server.registerTool(
    `${table.name}_delete`,
    {
      title: `Remove a row of ${table.name}`,
      description:
        `Removes a row of ${table.name}; its fields are kept in history. ` +
        'Asks first: without `confirm: true` nothing is removed, and the answer shows the row that would be. ' +
        'Confirm only once the person you are working for has agreed.',
      inputSchema: described({
        type: 'object',
        properties: {
          id: ID,
          rev: { type: 'integer', description: 'refused if the row was saved since this rev' },
          confirm: { type: 'boolean', description: 'true to remove it; anything else only shows what would be removed' },
        },
        required: ['id'],
        additionalProperties: false,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    run(async (args) => {
      kit.allow(table.write, 'write')
      const id = idOf(args)
      const store = kit.store(table)
      if (args.confirm !== true) {
        const row = await store.get(id)
        if (!row) throw new ApiError(404, `no ${table.name} row with id ${id}`)
        return answer({
          removed: false,
          row,
          message: `nothing was removed. to remove this row of ${table.name}, call ${table.name}_delete again with confirm: true (and rev: ${row.rev} to be sure it is this copy).`,
        })
      }
      await store.remove(id, revArg(args))
      return answer({ removed: true, id })
    }),
  )
}

/** A server with the tools whoever is asking may use. */
export function mcpServer(kit: McpKit): McpServer {
  const tables = Object.values(kit.schema.tables)
  const server = new McpServer(
    { name: kit.name, version: kit.version ?? '0.0.0' },
    {
      instructions:
        `${kit.name}'s data: ${tables.map((table) => `${table.name} (the sheet's "${table.tab}" tab)`).join(', ')}. ` +
        'Every row has an id, a rev counting its saves, and updatedAt. Lists come a page at a time; ask for the next page only when you need it. ' +
        "Every change is logged in the app's history under this access token's name, and reaches the sheet shortly after. " +
        'Removing a row asks for confirmation.',
    },
  )
  for (const table of tables) tableTools(server, kit, table)

  if (kit.may(kit.history.access, 'read')) {
    server.registerTool(
      'history_list',
      {
        title: 'Read the history log',
        description:
          'The log of every change to the data, newest first: who made it (a person, an access token, or the sheet), which row, and each field as `field: before → after`. ' +
          `At most \`limit\` entries (${PAGE_LIMIT.default} unless given, ${PAGE_LIMIT.max} at most); for older ones pass the smallest \`seq\` seen as \`before\`.`,
        inputSchema: described({
          type: 'object',
          properties: { limit: { type: 'integer', minimum: 1, maximum: PAGE_LIMIT.max }, before: { type: 'integer' } },
          additionalProperties: false,
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run(async (args) => {
        kit.allow(kit.history.access, 'read')
        const { limit } = pageArgs({ limit: args.limit })
        const before = args.before === undefined ? undefined : Number(args.before)
        if (before !== undefined && !Number.isInteger(before)) throw new ApiError(422, 'before must be a seq')
        return answer({ entries: await kit.history.read(limit, before) })
      }),
    )
  }
  return server
}
