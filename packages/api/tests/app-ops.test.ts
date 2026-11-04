import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { agentOpSchemas, defineOp } from '@tanstack/cms-core'
import type { StandardSchemaV1 } from '@tanstack/cms-core'
import { cmsTools, stageWrite } from '@tanstack/cms-core/server'
import {
  allOps,
  buildOpenApiDocument,
  createCmsApiHandler,
  invokeAnyOp,
} from '../src/index'
import { cleanup, req, setupCms } from './helpers'

const wordCount = defineOp({
  name: 'wordCount',
  method: 'GET',
  access: 'content.read',
  description: 'Count words in a string.',
  input: z.object({ text: z.string() }),
  run: async ({ text }, ctx) => ({
    words: text.split(/\s+/).filter(Boolean).length,
    actor: ctx.actor,
  }),
})

const suggestTitle = defineOp({
  name: 'suggest_title',
  access: 'content.write',
  description: 'Stage a new title for a post.',
  input: z.object({
    collection: z.string(),
    id: z.string(),
    title: z.string(),
  }),
  agent: { kind: 'write' },
  run: async (input, ctx) => {
    const pending = await stageWrite({
      collection: input.collection,
      docId: input.id,
      type: 'create',
      doc: { title: input.title },
      actor: ctx.actor,
    })
    return { pendingId: pending.id, actor: ctx.actor }
  },
})

afterEach(cleanup)

describe('app-defined operations', () => {
  it('validates names', () => {
    expect(() => defineOp({ ...wordCount, name: 'bad name' })).toThrow(
      /letters/,
    )
  })

  it('joins the registry, catalog, and OpenAPI document', async () => {
    setupCms({ ops: [wordCount, suggestTitle] })
    const all = allOps()
    expect(all.wordCount?.source).toBe('app')
    expect(all.suggest_title?.agent).toEqual({ kind: 'write' })
    expect(all.list_documents?.source).toBe('agent')
    expect(all.saveDoc?.source).toBe('builtin')
    expect(all.uploadImage?.source).toBe('builtin')

    const doc = buildOpenApiDocument() as { paths: Record<string, unknown> }
    expect(doc.paths['/api/cms/v1/ops/wordCount']).toBeDefined()
    expect(doc.paths['/api/cms/v1/ops/list_documents']).toBeDefined()
    expect(doc.paths['/api/cms/v1/ops/listUploadedMedia']).toBeDefined()

    const handler = createCmsApiHandler()
    const catalog = (await (
      await handler(req('/api/cms/v1', { role: 'admin' }))
    ).json()) as { ops: Array<{ name: string }> }
    expect(catalog.ops.map((o) => o.name)).toContain('wordCount')
  })

  it('runs over HTTP with access enforced', async () => {
    setupCms({ ops: [wordCount] })
    const handler = createCmsApiHandler()
    const input = encodeURIComponent(JSON.stringify({ text: 'one two three' }))
    const ok = await handler(
      req(`/api/cms/v1/ops/wordCount?input=${input}`, { role: 'viewer' }),
    )
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ result: { words: 3, actor: 'api' } })

    const anon = await handler(req(`/api/cms/v1/ops/wordCount?input=${input}`))
    expect(anon.status).toBe(401)

    const bad = await handler(
      req('/api/cms/v1/ops/wordCount', {
        role: 'viewer',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: 3 }),
      }),
    )
    expect(bad.status).toBe(400)
  })

  it('rejects names that collide with built-ins', () => {
    setupCms({ ops: [{ ...wordCount, name: 'saveDoc' }] })
    expect(() => allOps()).toThrow(/Duplicate/)
  })

  it('is an agent tool on every agent surface when marked `agent`', async () => {
    setupCms({ ops: [wordCount, suggestTitle] })
    const names = agentOpSchemas().map((o) => o.name)
    expect(names).toContain('suggest_title')
    expect(names).not.toContain('wordCount')
    expect((await cmsTools('mcp')).map((t) => t.name)).toContain(
      'suggest_title',
    )

    const handler = createCmsApiHandler()
    const res = await handler(
      req('/api/cms', {
        role: 'admin',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          op: 'suggest_title',
          input: { collection: 'post', id: 'hello', title: 'Hello' },
        }),
      }),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { result: { actor: string } }
    expect(body.result.actor).toBe('webmcp')

    const viaHttp = (await invokeAnyOp(
      'suggest_title',
      { collection: 'post', id: 'other', title: 'Other' },
      { request: req('/', { role: 'editor' }), actor: 'api' },
    )) as { actor: string }
    expect(viaHttp.actor).toBe('api')
  })

  it('serves built-in agent tools over the versioned HTTP API', async () => {
    setupCms()
    const handler = createCmsApiHandler()
    const res = await handler(
      req('/api/cms/v1/ops/list_collections', {
        role: 'viewer',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { result: Array<{ name: string }> }
    expect(body.result.map((c) => c.name)).toEqual(['post'])
  })

  it('cmsTools supports readOnly and include filters', async () => {
    setupCms({ ops: [suggestTitle] })
    const readTools = await cmsTools('ask', { readOnly: true })
    const names = readTools.map((t) => t.name)
    expect(names).toContain('list_documents')
    expect(names).toContain('read_document')
    expect(names).toContain('search_documents')
    expect(names).toContain('list_revisions')
    expect(names).not.toContain('create_document')
    expect(names).not.toContain('update_document')
    expect(names).not.toContain('delete_document')
    expect(names).not.toContain('suggest_title')

    const custom = await cmsTools('custom', {
      include: (op) => op.name === 'list_documents',
    })
    expect(custom.map((t) => t.name)).toEqual(['list_documents'])
  })
})

// A hand-rolled, non-zod Standard Schema validator: proves the op seam accepts
// any library implementing the `~standard` interface, not just zod. `requireN`
// rejects anything that isn't an object with a numeric `n`.
function requireN(withJsonSchema: boolean): StandardSchemaV1<
  { n: number },
  { n: number }
> & {
  toJsonSchema?: () => Record<string, unknown>
} {
  const schema: StandardSchemaV1<{ n: number }, { n: number }> & {
    toJsonSchema?: () => Record<string, unknown>
  } = {
    '~standard': {
      version: 1,
      vendor: 'test-standard-schema',
      validate: (value: unknown) => {
        if (
          value &&
          typeof value === 'object' &&
          typeof (value as { n?: unknown }).n === 'number'
        ) {
          return { value: { n: (value as { n: number }).n } }
        }
        return { issues: [{ message: 'Expected { n: number }.' }] }
      },
    },
  }
  if (withJsonSchema) {
    schema.toJsonSchema = () => ({
      type: 'object',
      properties: { n: { type: 'number' } },
      required: ['n'],
    })
  }
  return schema
}

describe('ops defined with a non-zod Standard Schema', () => {
  const doubleN = defineOp({
    name: 'doubleN',
    method: 'POST',
    access: 'content.read',
    description: 'Double a number validated by a non-zod Standard Schema.',
    input: requireN(true),
    run: async ({ n }) => ({ doubled: n * 2 }),
  })

  const doubleNoSchema = defineOp({
    name: 'doubleNoSchema',
    method: 'POST',
    access: 'content.read',
    description: 'Non-zod op without toJsonSchema (degrades gracefully).',
    input: requireN(false),
    run: async ({ n }) => ({ doubled: n * 2 }),
  })

  it('validates and rejects through invoke', async () => {
    setupCms({ ops: [doubleN] })
    const ok = (await invokeAnyOp(
      'doubleN',
      { n: 21 },
      { request: req('/', { role: 'viewer' }), actor: 'api' },
    )) as { doubled: number }
    expect(ok.doubled).toBe(42)

    await expect(
      invokeAnyOp(
        'doubleN',
        { n: 'nope' },
        { request: req('/', { role: 'viewer' }), actor: 'api' },
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('rejects over HTTP with a 400', async () => {
    setupCms({ ops: [doubleN] })
    const handler = createCmsApiHandler()
    const res = await handler(
      req('/api/cms/v1/ops/doubleN', {
        role: 'viewer',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ n: 'nope' }),
      }),
    )
    expect(res.status).toBe(400)
    const ok = await handler(
      req('/api/cms/v1/ops/doubleN', {
        role: 'viewer',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ n: 5 }),
      }),
    )
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ result: { doubled: 10 } })
  })

  it('uses toJsonSchema() for the OpenAPI input schema when provided', () => {
    setupCms({ ops: [doubleN] })
    const doc = buildOpenApiDocument() as {
      paths: Record<string, Record<string, any>>
    }
    const schema =
      doc.paths['/api/cms/v1/ops/doubleN']?.post?.requestBody.content[
        'application/json'
      ].schema
    expect(schema).toEqual({
      type: 'object',
      properties: { n: { type: 'number' } },
      required: ['n'],
    })
  })

  it('degrades to an open object schema without toJsonSchema (no throw)', () => {
    setupCms({ ops: [doubleNoSchema] })
    let doc: { paths: Record<string, Record<string, any>> } | undefined
    expect(() => {
      doc = buildOpenApiDocument() as typeof doc
    }).not.toThrow()
    const schema =
      doc!.paths['/api/cms/v1/ops/doubleNoSchema']?.post?.requestBody.content[
        'application/json'
      ].schema
    expect(schema).toEqual({ type: 'object' })
  })
})
