/**
 * OpenAPI 3.1 description of the versioned HTTP API, generated from the
 * operation Zod schemas (`GET /api/cms/v1/openapi.json`).
 */
import { CMS_ERROR_CODES } from '@tanstack/cms-core'
import { z } from 'zod'
import { ops } from './ops'
import type { CmsOpName } from './ops'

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

function inputSchema(schema: z.ZodType): JsonSchema {
  const out = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchema
  delete out.$schema
  return out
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
  for (const [name, op] of Object.entries(ops) as Array<
    [CmsOpName, (typeof ops)[CmsOpName]]
  >) {
    const schema = inputSchema(op.input as z.ZodType)
    const isPublic = op.access === 'public'
    const common = {
      operationId: name,
      summary: op.description,
      tags: [isPublic ? 'public' : op.access.split('.')[0]],
      'x-cms-access': op.access,
      ...(isPublic ? { security: [] } : {}),
      responses: {
        '200': {
          description: 'Operation result.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { result: {} },
                required: ['result'],
              },
            },
          },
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
