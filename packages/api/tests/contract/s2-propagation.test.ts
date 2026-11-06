import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  UNAUTHENTICATED_SESSION,
  canReadField,
  collections,
  defineCms,
  emptyDoc,
  schemaFor,
} from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  systemContext,
  queryDocumentSummariesAs,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../../src/http'
import { buildOpenApiDocument } from '../../src/openapi'
import { invokeAnyOp } from '../../src/ops'
import { cookieAuth, req } from '../helpers'
import type { Field } from '@tanstack/cms-core'

const tempDirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Seam S2 — One schema definition propagates to all five downstream surfaces', () => {
  it('propagates a single added field to DB/validation, HTTP API/OpenAPI, MCP tool metadata, admin form defaults, and FTS search', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-s2-'))
    tempDirs.push(dataDir)

    const baseFields: Array<Field> = [
      { name: 'title', label: 'Title', type: 'text', required: true },
    ]

    // Step 1: Register collection with only `title`
    defineCms({
      dataDir,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: baseFields,
        },
      ],
      blockTypes: [],
      auth: cookieAuth,
    })

    expect(collections().post!.fields.map((f) => f.name)).not.toContain(
      'locationTag',
    )

    // Step 2: Add one field (`locationTag`) to the collection definition — change nothing else
    const addedField: Field = {
      name: 'locationTag',
      label: 'Location Tag',
      type: 'text',
      defaultValue: 'Global',
    }
    defineCms({
      dataDir,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [...baseFields, addedField],
        },
      ],
      blockTypes: [],
      auth: cookieAuth,
    })

    const updatedPostCollection = collections().post!

    // Surface 1: Validation / DB schema (`schemaFor`)
    const zodSchema = schemaFor(updatedPostCollection)
    expect(
      zodSchema.safeParse({
        title: 'Hello',
        locationTag: 'Reykjavik',
        published: true,
      }).success,
    ).toBe(true)

    // Surface 2: Canned Admin form defaults & field readability (`emptyDoc` + `canReadField`)
    const defaultDoc = emptyDoc(updatedPostCollection)
    expect(defaultDoc.locationTag).toBe('Global')
    expect(canReadField(addedField, UNAUTHENTICATED_SESSION, null)).toBe(true)

    // Surface 3: MCP / Agent schema (`list_collections` operation)
    const mcpCollections = (await invokeAnyOp(
      'list_collections',
      {},
      { request: req('/api/cms/v1/ops/list_collections', { role: 'admin' }) },
    )) as Array<{
      name: string
      fields: Array<{ name: string; type: string }>
    }>
    const mcpPost = mcpCollections.find((c) => c.name === 'post')
    expect(mcpPost?.fields.some((f) => f.name === 'locationTag')).toBe(true)

    // Surface 4: HTTP API & OpenAPI specification
    const handler = createCmsApiHandler()
    await commitDocument('post', 'post-1', {
      title: 'Northern Lights Guide',
      locationTag: 'ReykjavikAurora',
      published: true,
    })

    const apiRes = await handler(
      req('/api/cms/v1/ops/getDocument', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ collection: 'post', id: 'post-1' }),
      }),
    )
    expect(apiRes.status).toBe(200)
    const apiBody = (await apiRes.json()) as {
      result: { doc: { locationTag?: string } }
    }
    expect(apiBody.result.doc.locationTag).toBe('ReykjavikAurora')

    const openApi = buildOpenApiDocument()
    expect(JSON.stringify(openApi)).toContain('post')

    // Surface 5: Search index (FTS query matches the new field value)
    const searchResult = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'post',
      search: 'ReykjavikAurora',
      columns: ['title', 'locationTag'],
    })
    expect(searchResult.total).toBe(1)
    expect(searchResult.items[0]?.id).toBe('post-1')
    expect(searchResult.items[0]?.values?.locationTag).toBe('ReykjavikAurora')
  })
})
