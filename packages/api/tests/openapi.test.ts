import { afterEach, describe, expect, it } from 'vitest'
import { createCmsApiHandler } from '../src/http'
import { buildOpenApiDocument } from '../src/openapi'
import { ops } from '../src/ops'
import { cleanup, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

describe('versioned HTTP API', () => {
  it('serves an OpenAPI document covering every op', async () => {
    setupCms()
    const res = await handler(
      new Request('https://cms.test/api/cms/v1/openapi.json'),
    )
    expect(res.headers.get('x-cms-api-version')).toBe('v1')
    const doc = (await res.json()) as {
      openapi: string
      servers: Array<{ url: string }>
      paths: Record<string, Record<string, Record<string, unknown>>>
    }
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.servers[0]?.url).toBe('https://cms.test')
    for (const [name, op] of Object.entries(ops)) {
      const item = doc.paths[`/api/cms/v1/ops/${name}`]
      expect(item?.post, name).toBeDefined()
      expect(Boolean(item?.get), name).toBe(op.method === 'GET')
      expect(item?.post?.['x-cms-access']).toBe(op.access)
    }
    const save = doc.paths['/api/cms/v1/ops/saveDoc']?.post as {
      requestBody: {
        content: {
          'application/json': {
            schema: { properties: Record<string, unknown>; required: string[] }
          }
        }
      }
    }
    const schema = save.requestBody.content['application/json'].schema
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(['collection', 'id', 'doc', 'publish']),
    )
    expect(schema.required).toEqual(
      expect.arrayContaining(['collection', 'id', 'doc']),
    )
    const pub = doc.paths['/api/cms/v1/ops/getPublicDocument']?.post
    expect(pub?.security).toEqual([])
  })

  it('describes op results and the non-op endpoints', () => {
    setupCms()
    const doc = buildOpenApiDocument() as {
      paths: Record<string, Record<string, any>>
    }
    const result = (path: string) =>
      doc.paths[path]?.post?.responses['200'].content['application/json'].schema
        .properties.result
    expect(
      result('/api/cms/v1/ops/listPublishedDocuments').properties,
    ).toHaveProperty('items')
    expect(result('/api/cms/v1/ops/saveDoc').required).toEqual(
      expect.arrayContaining(['ok', 'staged', 'doc']),
    )
    expect(
      result('/api/cms/v1/ops/uploadImage').properties.item.properties,
    ).toHaveProperty('url')
    for (const path of [
      '/api/cms/v1',
      '/api/cms/v1/openapi.json',
      '/api/cms/v1/events',
      '/api/media/{name}',
      '/sitemap.xml',
      '/robots.txt',
    ]) {
      expect(doc.paths[path]?.get, path).toBeDefined()
    }
    const mediaFormatParam = (
      doc.paths['/api/media/{name}']?.get?.parameters as Array<{
        name: string
        schema?: { enum?: Array<string> }
      }>
    ).find((p) => p.name === 'format')
    expect(mediaFormatParam?.schema?.enum).toEqual([
      'auto',
      'webp',
      'avif',
      'png',
      'jpeg',
    ])
    expect(doc.paths['/api/media']?.post).toBeDefined()
    expect(doc.paths['/api/mcp']?.post).toBeDefined()
  })

  it('JSON-serializes without loss', () => {
    setupCms()
    const doc = buildOpenApiDocument()
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc)
  })

  it('lists ops at the API root', async () => {
    setupCms()
    const res = await handler(new Request('https://cms.test/api/cms/v1'))
    const body = (await res.json()) as {
      version: string
      ops: Array<{ name: string }>
    }
    expect(body.version).toBe('v1')
    expect(body.ops.map((o) => o.name)).toContain('saveDoc')
  })

  it('accepts GET input as JSON and returns structured errors', async () => {
    setupCms()
    const input = encodeURIComponent(
      JSON.stringify({ collection: 'post', limit: 5 }),
    )
    const ok = await handler(
      new Request(
        `https://cms.test/api/cms/v1/ops/listPublishedDocuments?input=${input}`,
      ),
    )
    expect(ok.status).toBe(200)

    const unknown = await handler(
      new Request('https://cms.test/api/cms/v1/ops/nope', { method: 'POST' }),
    )
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({
      error: { code: 'NOT_FOUND', message: 'Unknown operation: nope' },
    })

    const wrongMethod = await handler(
      new Request('https://cms.test/api/cms/v1/ops/saveDoc'),
    )
    expect(wrongMethod.status).toBe(405)
    expect(
      ((await wrongMethod.json()) as { error: { code: string } }).error.code,
    ).toBe('METHOD_NOT_ALLOWED')

    const proto = await handler(
      new Request('https://cms.test/api/cms/v1/ops/constructor', {
        method: 'POST',
      }),
    )
    expect(proto.status).toBe(404)
  })
})

type Schema = {
  type?: string
  const?: unknown
  enum?: Array<unknown>
  required?: Array<string>
  properties?: Record<string, Schema>
  items?: Schema
}

/** The JSON Schema subset the hand-written endpoint docs use. */
function conforms(value: unknown, schema: Schema, path = '$'): Array<string> {
  const errors: Array<string> = []
  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path}: expected ${JSON.stringify(schema.const)}`)
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: ${JSON.stringify(value)} not in enum`)
  }
  const actual = Array.isArray(value) ? 'array' : typeof value
  const expected = schema.type === 'integer' ? 'number' : schema.type
  if (expected && actual !== expected) {
    errors.push(`${path}: expected ${schema.type}, got ${actual}`)
    return errors
  }
  if (actual === 'object' && value) {
    const obj = value as Record<string, unknown>
    for (const key of schema.required ?? []) {
      if (!(key in obj)) errors.push(`${path}.${key}: missing`)
    }
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in obj) errors.push(...conforms(obj[key], sub, `${path}.${key}`))
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) =>
      errors.push(...conforms(item, schema.items!, `${path}[${i}]`)),
    )
  }
  return errors
}

describe('endpoint contracts', () => {
  async function documented(
    path: string,
    method: 'get' | 'post',
    status: string,
  ) {
    const doc = buildOpenApiDocument() as {
      paths: Record<string, Record<string, any>>
    }
    const op = doc.paths[path]?.[method]
    expect(op, `${method.toUpperCase()} ${path} is documented`).toBeDefined()
    return op.responses[status].content['application/json'].schema as Schema
  }

  it('the catalog matches its documented, unwrapped shape', async () => {
    setupCms()
    const res = await handler(new Request('https://cms.test/api/cms/v1'))
    const body = await res.json()
    expect(body).not.toHaveProperty('result')
    expect(
      conforms(body, await documented('/api/cms/v1', 'get', '200')),
    ).toEqual([])
  })

  it('health matches its documented shape', async () => {
    setupCms()
    const res = await handler(new Request('https://cms.test/api/cms/v1/health'))
    expect(res.status).toBe(200)
    expect(
      conforms(
        await res.json(),
        await documented('/api/cms/v1/health', 'get', '200'),
      ),
    ).toEqual([])
    expect(await documented('/api/cms/v1/health', 'get', '503')).toBeDefined()
  })

  it('the WebMCP tool list matches its documented shape', async () => {
    setupCms()
    const res = await handler(new Request('https://cms.test/api/cms'))
    expect(
      conforms(await res.json(), await documented('/api/cms', 'get', '200')),
    ).toEqual([])
    const doc = buildOpenApiDocument() as {
      paths: Record<string, Record<string, any>>
    }
    expect(doc.paths['/api/cms']?.post?.['x-cms-access']).toBe('agent.use')
  })

  it('every routed non-op path is documented', () => {
    setupCms()
    const doc = buildOpenApiDocument() as { paths: Record<string, unknown> }
    for (const path of [
      '/api/cms/v1',
      '/api/cms/v1/openapi.json',
      '/api/cms/v1/health',
      '/api/cms/v1/events',
      '/api/cms',
      '/api/mcp',
      '/api/media',
      '/api/media/{name}',
      '/sitemap.xml',
      '/robots.txt',
    ]) {
      expect(doc.paths[path], path).toBeDefined()
    }
  })
})
