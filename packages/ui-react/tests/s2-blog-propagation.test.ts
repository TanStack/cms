import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collections, defineCms, schemaFor } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  systemContext,
  queryDocumentSummariesAs,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { invokeAnyOp } from '@tanstack/cms-api'
import { columnFields } from '../src/primitives'
import type { Field } from '@tanstack/cms-core'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('Seam S2 on blog representative — add-one-field propagation across all 5 surfaces', () => {
  it('propagates a single added field on the blog post collection to DB validation, HTTP API, MCP tools, admin columnFields, and FTS search', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-blog-s2-'))
    dirs.push(dataDir)

    const blogBaseFields: Array<Field> = [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
    ]

    // Add one field (`readingTimeMinutes`) to the blog post collection
    const addedField: Field = {
      name: 'readingTimeMinutes',
      label: 'Reading Time (min)',
      type: 'number',
    }

    defineCms({
      dataDir,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [...blogBaseFields, addedField],
        },
      ],
      blockTypes: [],
      auth: {
        getUser: () => ({ id: 'u-admin', name: 'Admin', role: 'admin' }),
      },
    })

    const postCol = collections().post!

    // 1. Admin form / list column primitives surface
    expect(columnFields('post').map((f) => f.name)).toContain(
      'readingTimeMinutes',
    )

    // 2. DB & Validation schema
    expect(
      schemaFor(postCol).safeParse({
        title: 'Seam S2 Post',
        slug: 'seam-s2-post',
        excerpt: 'Single source of truth',
        readingTimeMinutes: 7,
        published: true,
      }).success,
    ).toBe(true)

    // 3. MCP collection schema
    const mcpCols = (await invokeAnyOp(
      'list_collections',
      {},
      {
        request: new Request(
          'http://localhost/api/cms/v1/ops/list_collections',
        ),
      },
    )) as Array<{ name: string; fields: Array<{ name: string }> }>
    expect(
      mcpCols
        .find((c) => c.name === 'post')
        ?.fields.some((f) => f.name === 'readingTimeMinutes'),
    ).toBe(true)

    // 4. HTTP API
    await commitDocument('post', 's2-post', {
      title: 'Seam S2 Post UniqueTokenXYZ',
      slug: 'seam-s2-post',
      excerpt: 'Single source of truth',
      readingTimeMinutes: 7,
      published: true,
    })

    const handler = createCmsApiHandler()
    const res = await handler(
      new Request('http://localhost/api/cms/v1/ops/getDocument', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ collection: 'post', id: 's2-post' }),
      }),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      result: { doc: { readingTimeMinutes?: number } }
    }
    expect(body.result.doc.readingTimeMinutes).toBe(7)

    // 5. Search index
    const search = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'post',
      search: 'UniqueTokenXYZ',
      columns: ['title', 'readingTimeMinutes'],
    })
    expect(search.total).toBe(1)
    expect(search.items[0]?.values?.readingTimeMinutes).toBe(7)
  })
})
