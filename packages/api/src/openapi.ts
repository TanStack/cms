/**
 * OpenAPI 3.1 description of the versioned HTTP API, generated from the
 * operation Zod schemas (`GET /api/cms/v1/openapi.json`).
 */
import { CMS_ERROR_CODES } from '@tanstack/cms-core'
import { z } from 'zod'
import { allOps } from './ops'
import type { OpInputSchema } from '@tanstack/cms-core'

/** Version segment of the HTTP API. Bumped only for breaking changes. */
export const CMS_API_VERSION = 'v1'
export const CMS_API_BASE = `/api/cms/${CMS_API_VERSION}`

export interface OpenApiOptions {
  title?: string
  /** API version string shown in `info.version`. */
  version?: string
  /** Server URL, e.g. `https://cms.example.com`. */
  serverUrl?: string
}

type JsonSchema = Record<string, unknown>

/** A zod schema carries the Standard Schema brand with `vendor: "zod"`. */
function isZodSchema(schema: unknown): schema is z.ZodType {
  const vendor = (
    schema as { '~standard'?: { vendor?: string } } | null | undefined
  )?.['~standard']?.vendor
  return vendor === 'zod'
}

function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const out = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
  }) as JsonSchema
  delete out.$schema
  return out
}

/**
 * JSON Schema for an op's input (any Standard Schema), for the OpenAPI/MCP
 * surface. zod schemas use the existing `z.toJSONSchema` so their output is
 * byte-for-byte unchanged. A non-zod Standard Schema may provide an optional
 * `toJsonSchema()` to describe itself; when it does not, Standard Schema alone
 * cannot produce JSON Schema, so we degrade to an open object schema (`{ type:
 * 'object' }`) rather than throwing — the op still validates and runs, it just
 * is not fully described in the document.
 */
function inputJsonSchema(schema: OpInputSchema): JsonSchema {
  if (isZodSchema(schema)) return jsonSchema(schema, 'input')
  if (typeof schema.toJsonSchema === 'function') {
    try {
      const out = { ...schema.toJsonSchema() }
      delete out.$schema
      return out
    } catch {
      // A broken `toJsonSchema()` must not break the whole document.
      return { type: 'object' }
    }
  }
  return { type: 'object' }
}

const resultEnvelope = (result: JsonSchema = {}) => ({
  type: 'object',
  properties: { result },
  required: ['result'],
})

const json = (schema: JsonSchema) => ({
  content: { 'application/json': { schema } },
})

const MEDIA_ITEM: JsonSchema = {
  type: 'object',
  required: [
    'id',
    'key',
    'filename',
    'ext',
    'mime',
    'sizeBytes',
    'createdAt',
    'url',
  ],
  properties: {
    id: { type: 'string' },
    key: { type: 'string' },
    filename: { type: 'string' },
    ext: { type: 'string' },
    mime: { type: 'string' },
    sizeBytes: { type: 'number' },
    width: { type: 'number' },
    height: { type: 'number' },
    alt: { type: 'string' },
    createdAt: { type: 'string' },
    url: { type: 'string' },
  },
}

const errorResponse = (description: string) => ({
  description,
  content: {
    'application/json': { schema: { $ref: '#/components/schemas/Error' } },
  },
})

export function buildOpenApiDocument(
  options: OpenApiOptions = {},
): Record<string, unknown> {
  const paths: Record<string, unknown> = {}
  for (const op of Object.values(allOps())) {
    const name = op.name
    const schema = inputJsonSchema(op.input)
    const isPublic = op.access === 'public'
    const common = {
      operationId: name,
      summary: op.description,
      tags: [
        op.agent ? 'agent' : isPublic ? 'public' : op.access.split('.')[0],
      ],
      'x-cms-access': op.access,
      'x-cms-source': op.source,
      ...(isPublic ? { security: [] } : {}),
      responses: {
        '200': {
          description: 'Operation result.',
          ...json(
            resultEnvelope(
              op.output ? jsonSchema(op.output, 'output') : undefined,
            ),
          ),
        },
        '400': errorResponse('Invalid input (`BAD_REQUEST`).'),
        ...(isPublic
          ? {}
          : {
              '401': errorResponse('No session or API key (`UNAUTHORIZED`).'),
              '403': errorResponse('Missing permission (`FORBIDDEN`).'),
            }),
        '429': errorResponse('Rate limited (`RATE_LIMITED`).'),
        default: errorResponse('Any other error.'),
      },
    }
    const item: Record<string, unknown> = {
      post: {
        ...common,
        requestBody: {
          required: true,
          content: { 'application/json': { schema } },
        },
      },
    }
    if (op.method === 'GET') {
      item.get = {
        ...common,
        operationId: `${name}Get`,
        parameters: [
          {
            name: 'input',
            in: 'query',
            required: false,
            description: 'The operation input as JSON.',
            content: { 'application/json': { schema } },
          },
        ],
      }
    }
    paths[`${CMS_API_BASE}/ops/${name}`] = item
  }
  Object.assign(paths, endpointPaths())

  return {
    openapi: '3.1.0',
    info: {
      title: options.title ?? 'TanStack CMS API',
      version: options.version ?? CMS_API_VERSION,
    },
    ...(options.serverUrl ? { servers: [{ url: options.serverUrl }] } : {}),
    security: [{ bearerAuth: [] }, { apiKeyHeader: [] }, { session: [] }],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'A CMS API key (`Authorization: Bearer tscms_…`).',
        },
        apiKeyHeader: { type: 'apiKey', in: 'header', name: 'x-cms-api-key' },
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: 'session',
          description:
            "The app's auth session (`defineCms({ auth })`); the cookie name depends on the provider. Browser requests must be same-origin.",
        },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: {
                  type: 'string',
                  enum: [...CMS_ERROR_CODES],
                },
                message: { type: 'string' },
                details: {},
              },
            },
          },
        },
      },
    },
  }
}

const unauthorized = {
  '401': errorResponse('No session or API key (`UNAUTHORIZED`).'),
  '403': errorResponse('Missing permission (`FORBIDDEN`).'),
}

/** The endpoints that aren't operations. */
function endpointPaths(): Record<string, unknown> {
  return {
    [CMS_API_BASE]: {
      get: {
        operationId: 'listOperations',
        summary: 'The API version and every operation with its access.',
        tags: ['meta'],
        security: [],
        responses: {
          '200': {
            description:
              'Operation index (not wrapped in `{ result }`). `agent` is present for ops exposed as agent tools.',
            ...json({
              type: 'object',
              required: ['version', 'ops'],
              properties: {
                version: { type: 'string', const: CMS_API_VERSION },
                ops: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: [
                      'name',
                      'description',
                      'method',
                      'access',
                      'source',
                    ],
                    properties: {
                      name: { type: 'string' },
                      description: { type: 'string' },
                      method: { type: 'string', enum: ['GET', 'POST'] },
                      access: { type: 'string' },
                      source: {
                        type: 'string',
                        enum: ['builtin', 'agent', 'app'],
                      },
                      agent: { type: 'object' },
                    },
                  },
                },
              },
            }),
          },
        },
      },
    },
    [`${CMS_API_BASE}/health`]: {
      get: {
        operationId: 'health',
        summary:
          'Storage and schema check for load balancers and readiness probes. No auth.',
        tags: ['meta'],
        security: [],
        responses: {
          '200': {
            description:
              'Storage answers and its schema is current. `schema` is absent for adapters that do not report one.',
            ...json({
              type: 'object',
              required: ['ok'],
              properties: {
                ok: { type: 'boolean', const: true },
                schema: {
                  type: 'object',
                  required: ['current', 'latest'],
                  properties: {
                    current: { type: 'integer' },
                    latest: { type: 'integer' },
                  },
                },
              },
            }),
          },
          '503': {
            description:
              'Storage is unreachable or needs a migration. The cause is logged, not returned.',
            ...json({
              type: 'object',
              required: ['ok'],
              properties: { ok: { type: 'boolean', const: false } },
            }),
          },
        },
      },
    },
    [`${CMS_API_BASE}/openapi.json`]: {
      get: {
        operationId: 'openApiDocument',
        summary: 'This document.',
        tags: ['meta'],
        security: [],
        responses: {
          '200': {
            description: 'OpenAPI 3.1 document.',
            ...json({ type: 'object' }),
          },
        },
      },
    },
    [`${CMS_API_BASE}/events`]: {
      get: {
        operationId: 'contentEvents',
        summary:
          'Server-Sent Events stream of content changes the session may read. Requires `content.read`; open streams are capped per client.',
        tags: ['content'],
        'x-cms-access': 'content.read',
        parameters: [
          {
            name: 'collection',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'Only events for this collection.',
          },
        ],
        responses: {
          '200': {
            description:
              'An `event: connected` frame, then one `data:` frame per change: `{ event, collection, id, at }`.',
            content: {
              'text/event-stream': {
                schema: {
                  type: 'object',
                  required: ['event', 'collection', 'id', 'at'],
                  properties: {
                    event: {
                      type: 'string',
                      enum: [
                        'document.created',
                        'document.updated',
                        'document.published',
                        'document.unpublished',
                        'document.deleted',
                      ],
                    },
                    collection: { type: 'string' },
                    id: { type: 'string' },
                    at: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          },
          ...unauthorized,
          '404': errorResponse('Unknown collection (`NOT_FOUND`).'),
          '429': errorResponse('Too many open streams (`RATE_LIMITED`).'),
        },
      },
    },
    '/api/media': {
      post: {
        operationId: 'uploadMedia',
        summary:
          'Upload a file: multipart with a `file` field (and optional `alt`), or the raw bytes with `?filename=&alt=`.',
        tags: ['media'],
        'x-cms-access': 'media.upload',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: {
                  file: { type: 'string', format: 'binary' },
                  alt: { type: 'string' },
                },
              },
            },
            'application/octet-stream': {
              schema: { type: 'string', format: 'binary' },
            },
          },
        },
        responses: {
          '201': {
            description: 'The stored media item.',
            ...json(resultEnvelope(MEDIA_ITEM)),
          },
          ...unauthorized,
          '413': errorResponse(
            'Over `uploads.maxBytes` (`PAYLOAD_TOO_LARGE`).',
          ),
          '415': errorResponse(
            'Not an accepted image type (`UNSUPPORTED_MEDIA_TYPE`).',
          ),
          '429': errorResponse('Rate limited (`RATE_LIMITED`).'),
        },
      },
    },
    '/api/media/{name}': {
      get: {
        operationId: 'getMedia',
        summary: 'Serve a media file, optionally resized or converted.',
        tags: ['media'],
        security: [],
        parameters: [
          {
            name: 'name',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
          {
            name: 'w',
            in: 'query',
            required: false,
            schema: { type: 'integer' },
            description: 'Width in pixels (snapped to a fixed set).',
          },
          {
            name: 'format',
            in: 'query',
            required: false,
            schema: {
              type: 'string',
              enum: ['auto', 'webp', 'avif', 'png', 'jpeg'],
            },
          },
          {
            name: 'q',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 30, maximum: 100 },
            description:
              'Encoder quality, rounded up to 30, 50, 65, 80, 90, or 100 (default 80).',
          },
        ],
        responses: {
          '200': {
            description: 'The file bytes.',
            content: {
              '*/*': { schema: { type: 'string', format: 'binary' } },
            },
          },
          '404': errorResponse('No such media (`NOT_FOUND`).'),
        },
      },
    },
    '/api/mcp': {
      post: {
        operationId: 'mcp',
        summary:
          'Model Context Protocol server (Streamable HTTP, JSON-RPC 2.0). `GET` and `DELETE` are also accepted per the transport.',
        tags: ['agent'],
        'x-cms-access': 'agent.use',
        requestBody: {
          required: true,
          ...json({ type: 'object', description: 'A JSON-RPC 2.0 message.' }),
        },
        responses: {
          '200': {
            description: 'A JSON-RPC response, or an SSE stream of them.',
          },
          ...unauthorized,
          '429': errorResponse('Rate limited (`RATE_LIMITED`).'),
        },
      },
    },
    '/api/cms': {
      get: {
        operationId: 'listAgentTools',
        summary:
          'Agent tools for in-page WebMCP handlers (experimental; not covered by semver).',
        tags: ['agent'],
        security: [],
        responses: {
          '200': {
            description: 'The agent tool list (not wrapped in `{ result }`).',
            ...json({
              type: 'object',
              required: ['ops'],
              properties: {
                ops: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['name', 'description', 'kind'],
                    properties: {
                      name: { type: 'string' },
                      description: { type: 'string' },
                      kind: { type: 'string', enum: ['read', 'write'] },
                    },
                  },
                },
              },
            }),
          },
        },
      },
      post: {
        operationId: 'runAgentTool',
        summary:
          'Run one agent tool as the session (experimental; not covered by semver). Same-origin only; writes are staged for review.',
        tags: ['agent'],
        'x-cms-access': 'agent.use',
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['op'],
            properties: {
              op: { type: 'string' },
              input: { type: 'object' },
            },
          }),
        },
        responses: {
          '200': {
            description: 'The tool result.',
            ...json(resultEnvelope()),
          },
          '400': errorResponse(
            'Unknown tool or invalid input (`BAD_REQUEST`).',
          ),
          ...unauthorized,
          '429': errorResponse('Rate limited (`RATE_LIMITED`).'),
        },
      },
    },
    '/sitemap.xml': {
      get: {
        operationId: 'sitemap',
        summary: 'Published documents of collections that define `path`.',
        tags: ['seo'],
        security: [],
        responses: {
          '200': {
            description: 'Sitemap XML.',
            content: { 'application/xml': { schema: { type: 'string' } } },
          },
        },
      },
    },
    '/robots.txt': {
      get: {
        operationId: 'robots',
        summary: 'robots.txt pointing at the sitemap.',
        tags: ['seo'],
        security: [],
        responses: {
          '200': {
            description: 'robots.txt.',
            content: { 'text/plain': { schema: { type: 'string' } } },
          },
        },
      },
    },
  }
}
