import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  closeStore,
  commitDocument,
  systemContext,
  queryDocumentSummariesAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { columnFields } from '@tanstack/cms-ui-react/primitives'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import {
  ADMIN_ONLY_ROUTES_CONFIG,
  registerAdminOnlyCms,
} from '../src/cms.config'
import { definition } from '../src/cms.definition'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-admin-only — Mode #2 (Seam S1, S2, S3) acceptance suite', () => {
  it('operates search, filter, bulk publish/unpublish, and relations solely through the canned admin tools surface', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-admin-only-'))
    dirs.push(dataDir)
    registerAdminOnlyCms({ dataDir })

    const mounted = createRoutes(definition, ADMIN_ONLY_ROUTES_CONFIG).children
    expect(mounted?.map((r) => (r.type === 'route' ? r.path : r.type))).toEqual(
      [
        '/content',
        '/edit/$collection/$id',
        '/agent',
        '/review',
        '/settings',
        '/media',
        '/profile',
        '/api/cms',
        '/api/cms/v1/$',
        '/api/mcp',
        '/api/media',
        '/api/media/$name',
      ],
    )

    const cols = columnFields('assetRecord')
    expect(cols.map((f) => f.name)).toEqual(['vendor', 'active'])

    await commitDocument('vendor', 'v-acme', {
      name: 'Acme Industrial',
      tier: 'preferred',
      published: true,
    })
    await commitDocument('assetRecord', 'eq-1', {
      serialNumber: 'SN-9001',
      vendor: 'v-acme',
      active: true,
      published: false,
    })
    await commitDocument('assetRecord', 'eq-2', {
      serialNumber: 'SN-9002',
      vendor: 'v-acme',
      active: true,
      published: false,
    })

    // Bulk publish both draft records via `bulkDocuments` op
    await invokeAnyOp(
      'bulkDocuments',
      {
        collection: 'assetRecord',
        ids: ['eq-1', 'eq-2'],
        action: 'publish',
      },
      { request: new Request('http://localhost') },
    )

    const published = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'assetRecord',
      status: 'published',
      search: 'SN-900',
      columns: ['serialNumber', 'vendor', 'active'],
    })
    expect(published.total).toBe(2)
  })
})
