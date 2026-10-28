/**
 * The app described for tools that didn't come with it: each table's rows as
 * json schema, and the whole api as an openapi document. Both come from the
 * schema, so they say what the api accepts without being kept up by hand.
 * The mcp endpoint gives its tools the same schemas.
 */
import type { Access, Column, Schema, Table } from './schema.js'
import { FILTERABLE } from './rows.js'

export type JsonSchema = Record<string, unknown>

/** One column's values. Left nullable unless the column is required. */
export function columnSchema(column: Column<any>, options: { nullable?: boolean } = {}): JsonSchema {
  const schema: JsonSchema = { description: `the sheet's "${column.header}" column` }
  switch (column.kind) {
    case 'text':
      schema.type = 'string'
      break
    case 'integer':
      schema.type = 'integer'
      break
    case 'number':
      schema.type = 'number'
      break
    case 'boolean':
      schema.type = 'boolean'
      break
    case 'date':
      schema.type = 'string'
      schema.format = 'date'
      schema.description += ', a day written as YYYY-MM-DD'
      break
    case 'list':
      schema.type = 'array'
      schema.items = column.oneOf ? { type: 'string', enum: [...column.oneOf] } : { type: 'string' }
      break
    case 'json':
      schema.description += ', any json value'
      return schema
  }
  if (column.oneOf && column.kind !== 'list') schema.enum = [...column.oneOf]
  if (options.nullable ?? !column.required) {
    schema.type = [schema.type as string, 'null']
    if (schema.enum) schema.enum = [...(schema.enum as unknown[]), null]
  }
  return schema
}

const ownFields = (table: Table) =>
  Object.fromEntries(Object.entries(table.columns).map(([key, column]) => [key, columnSchema(column)]))

const required = (table: Table) => Object.entries(table.columns).filter(([, column]) => column.required).map(([key]) => key)

/** A row as the api returns it. */
export function rowSchema(table: Table): JsonSchema {
  return {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'the row id, minted when it was added; it never changes' },
      rev: { type: 'integer', description: 'how many times the row has been saved; send it back with a change so a stale copy is refused' },
      updatedAt: { type: 'string', format: 'date-time' },
      ...ownFields(table),
    },
    required: ['id', 'rev', 'updatedAt'],
  }
}

/** What adding a row takes: its own fields, the required ones required. */
export function createSchema(table: Table): JsonSchema {
  const needed = required(table)
  return { type: 'object', properties: ownFields(table), ...(needed.length ? { required: needed } : {}), additionalProperties: false }
}

/** What changing a row takes: any of its own fields, and the rev the change was made from. */
export function patchSchema(table: Table): JsonSchema {
  return {
    type: 'object',
    properties: {
      rev: { type: 'integer', description: 'the rev of the copy the change was made from; refused if the row was saved since' },
      ...ownFields(table),
    },
    additionalProperties: false,
  }
}

/** The fields a page of rows can be narrowed by. */
export function whereSchema(table: Table): JsonSchema {
  const fields = Object.entries(table.columns).filter(([, column]) => FILTERABLE.includes(column.kind))
  return {
    type: 'object',
    description: 'only the rows whose fields equal these values; null finds the rows where a field is empty',
    properties: {
      id: { type: 'string' },
      ...Object.fromEntries(fields.map(([key, column]) => [key, columnSchema(column, { nullable: true })])),
    },
    additionalProperties: false,
  }
}

export const PAGE_LIMIT = { default: 50, max: 100 }

// --- openapi ------------------------------------------------------------------

export interface DescribeOptions {
  name: string
  version?: string
  /** Where the api is served, `https://…/api/v1`. */
  server?: string
  /** The app's own endpoints, as `METHOD /path`, which the schema says nothing about. */
  extra?: { method: string; path: string }[]
  historyAccess?: Exclude<Access, 'public'>
}

const TABLE_NAME = (name: string) => name[0]!.toUpperCase() + name.slice(1)
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const json = (schema: JsonSchema) => ({ 'application/json': { schema } })
const ok = (description: string, properties: JsonSchema = {}) => ({
  description,
  content: json({ type: 'object', properties: { ok: { const: true }, ...properties }, required: ['ok'] }),
})

const WHO: Record<Access, string> = {
  public: 'anyone',
  member: 'people on the allowlist and access tokens',
  admin: 'signed-in admins',
}

function errors(access: Access, write: boolean) {
  const answers: Record<string, unknown> = {}
  if (write) answers['422'] = { $ref: '#/components/responses/Invalid' }
  if (access !== 'public' || write) {
    answers['401'] = { $ref: '#/components/responses/Error' }
    answers['403'] = { $ref: '#/components/responses/Error' }
    answers['429'] = { $ref: '#/components/responses/Limited' }
  }
  return answers
}

const security = (access: Access, write: boolean) => (access === 'public' && !write ? [{}, { bearer: [] }] : [{ bearer: [] }])

function tablePaths(table: Table) {
  const name = TABLE_NAME(table.name)
  const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
  const revParam = { name: 'rev', in: 'query', required: false, schema: { type: 'integer' }, description: 'refused if the row was saved since this rev' }
  const read = { tags: [table.name], security: security(table.read, false) }
  const write = { tags: [table.name], security: security(table.write, true) }
  return {
    [`/${table.name}`]: {
      get: {
        ...read,
        operationId: `list_${table.name}`,
        summary: `rows of ${table.name} (the sheet's "${table.tab}" tab), in id order`,
        description: `who: ${WHO[table.read]}. without \`limit\`, every row; with it, a page, and \`next\` to send as \`after\` for the one that follows.`,
        parameters: [
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: PAGE_LIMIT.max } },
          { name: 'after', in: 'query', required: false, schema: { type: 'string' }, description: 'the `next` of the page before' },
        ],
        responses: { 200: ok('the rows', { rows: { type: 'array', items: ref(name) }, next: { type: ['string', 'null'] } }), ...errors(table.read, false) },
      },
      post: {
        ...write,
        operationId: `create_${table.name}`,
        summary: `adds a row to ${table.name}; its id is minted`,
        description: `who: ${WHO[table.write]} (a write token). an \`x-request-id\` header makes a retry of the same request add nothing.`,
        parameters: [{ name: 'x-request-id', in: 'header', required: false, schema: { type: 'string', maxLength: 100 } }],
        requestBody: { required: true, content: json(ref(`${name}Input`)) },
        responses: { 201: ok('the row added', { row: ref(name) }), ...errors(table.write, true) },
      },
    },
    [`/${table.name}/{id}`]: {
      get: {
        ...read,
        operationId: `get_${table.name}`,
        summary: `one row of ${table.name}`,
        parameters: [idParam],
        responses: { 200: ok('the row', { row: ref(name) }), 404: { $ref: '#/components/responses/Error' }, ...errors(table.read, false) },
      },
      patch: {
        ...write,
        operationId: `update_${table.name}`,
        summary: `changes the fields sent of a row of ${table.name}`,
        parameters: [idParam],
        requestBody: { required: true, content: json(ref(`${name}Patch`)) },
        responses: {
          200: ok('the row as saved', { row: ref(name) }),
          404: { $ref: '#/components/responses/Error' },
          409: { $ref: '#/components/responses/Error' },
          ...errors(table.write, true),
        },
      },
      delete: {
        ...write,
        operationId: `delete_${table.name}`,
        summary: `removes a row of ${table.name}; its fields are kept in history`,
        parameters: [idParam, revParam],
        responses: {
          200: ok('removed'),
          404: { $ref: '#/components/responses/Error' },
          409: { $ref: '#/components/responses/Error' },
          ...errors(table.write, true),
        },
      },
    },
  }
}

function corePaths(options: DescribeOptions) {
  const admin = (summary: string, extra: Record<string, unknown> = {}) => ({ tags: ['admin'], summary, security: [{ bearer: [] }], ...extra })
  const history = options.historyAccess ?? 'member'
  return {
    '/health': { get: { tags: ['app'], operationId: 'health', summary: "the app's name and version", security: [{}], responses: { 200: ok('up') } } },
    '/openapi.json': { get: { tags: ['app'], operationId: 'openapi', summary: 'this description', security: [{}], responses: { 200: { description: 'an openapi document' } } } },
    '/mcp': {
      post: {
        tags: ['app'],
        operationId: 'mcp',
        summary: "the app's tables as tools for an ai assistant, over the model context protocol (streamable http)",
        security: [{ bearer: [] }],
        responses: { 200: { description: 'a json-rpc answer' }, 401: { $ref: '#/components/responses/Error' }, 429: { $ref: '#/components/responses/Limited' } },
      },
    },
    '/session': {
      get: {
        tags: ['app'],
        operationId: 'session',
        summary: 'who the bearer token belongs to: a person, or an access token with its name and scope',
        security: [{ bearer: [] }],
        responses: { 200: ok('who'), 401: { $ref: '#/components/responses/Error' } },
      },
    },
    '/history': {
      get: {
        tags: ['app'],
        operationId: 'history',
        summary: 'the log of every change, newest first',
        description: `who: ${WHO[history]}.`,
        security: [{ bearer: [] }],
        parameters: [
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 500, default: 100 } },
          { name: 'before', in: 'query', required: false, schema: { type: 'integer' }, description: 'the seq of the oldest entry already seen' },
        ],
        responses: { 200: ok('the entries', { entries: { type: 'array', items: ref('HistoryEntry') } }), ...errors(history, false) },
      },
    },
    '/tokens': {
      get: admin('the access tokens, without their secrets', { operationId: 'list_tokens', responses: { 200: ok('the tokens'), ...errors('admin', false) } }),
      post: admin('makes an access token, shown in this answer only', {
        operationId: 'create_token',
        requestBody: { required: true, content: json({ type: 'object', properties: { name: { type: 'string' }, scope: { enum: ['read', 'write'] } }, required: ['name', 'scope'] }) },
        responses: { 201: ok('the token', { token: { type: 'string' } }), ...errors('admin', true) },
      }),
    },
    '/tokens/{id}': {
      delete: admin('revokes an access token', {
        operationId: 'revoke_token',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: ok('revoked'), 404: { $ref: '#/components/responses/Error' }, ...errors('admin', true) },
      }),
    },
  }
}

/** The app's api as an openapi 3.1 document. */
export function openApiOf(schema: Schema, options: DescribeOptions) {
  const tables = Object.values(schema.tables)
  const paths: Record<string, Record<string, unknown>> = { ...corePaths(options) }
  for (const table of tables) Object.assign(paths, tablePaths(table))

  // the app's own endpoints are named, though the schema can't say what they take
  for (const { method, path } of options.extra ?? []) {
    const openPath = path.replace(/:(\w+)/g, '{$1}')
    const verb = method.toLowerCase()
    if (paths[openPath]?.[verb]) continue
    const parameters = [...path.matchAll(/:(\w+)/g)].map((match) => ({ name: match[1], in: 'path', required: true, schema: { type: 'string' } }))
    paths[openPath] = {
      ...paths[openPath],
      [verb]: {
        tags: ['app'],
        summary: "an endpoint of the app's own",
        ...(parameters.length ? { parameters } : {}),
        responses: { 200: { description: 'json shaped { ok: true, … }' } },
      },
    }
  }

  const schemas: Record<string, JsonSchema> = {
    Error: {
      type: 'object',
      properties: { ok: { const: false }, error: { type: 'string' }, details: {} },
      required: ['ok', 'error'],
    },
    HistoryEntry: {
      type: 'object',
      properties: {
        seq: { type: 'integer' },
        at: { type: 'string', format: 'date-time' },
        actor: { type: 'string', description: "who made the change: a person's name, an access token's name, or sheet" },
        actorKind: { type: 'string' },
        action: { type: 'string' },
        entity: { type: 'string', description: 'the table' },
        entityId: { type: 'string' },
        label: { type: 'string' },
        changes: { type: 'string', description: 'each field changed, `field: before → after`' },
      },
    },
  }
  for (const table of tables) {
    const name = TABLE_NAME(table.name)
    schemas[name] = rowSchema(table)
    schemas[`${name}Input`] = createSchema(table)
    schemas[`${name}Patch`] = patchSchema(table)
  }

  const error = (description: string) => ({ description, content: json(ref('Error')) })
  return {
    openapi: '3.1.0',
    info: {
      title: options.name,
      version: options.version ?? '0.0.0',
      description:
        'every answer is json shaped { ok: true, … } or { ok: false, error, details? }. send `authorization: bearer <token>`: ' +
        'a session from signing in, or an access token an admin made.',
    },
    ...(options.server ? { servers: [{ url: options.server }] } : {}),
    tags: [{ name: 'app' }, ...tables.map((table) => ({ name: table.name, description: `the sheet's "${table.tab}" tab` })), { name: 'admin' }],
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'a session token (pms_…) or an access token (pmt_…)' } },
      schemas,
      responses: {
        Error: error('refused; `error` says why'),
        Invalid: error('a row that does not validate; `details` lists each field and what is wrong with it'),
        Limited: {
          ...error("over an access token's limit; try again after the seconds in `retry-after`"),
          headers: { 'retry-after': { schema: { type: 'integer' } } },
        },
      },
    },
  }
}
