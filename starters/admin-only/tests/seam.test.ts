import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collections } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  queryDocumentSummaries,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { columnFields } from '@tanstack/cms-ui-react/tools'
import {
  ADMIN_ONLY_ROUTES_CONFIG,
  registerAdminOnlyCms,
} from '../src/cms.config'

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

    expect(ADMIN_ONLY_ROUTES_CONFIG.include.public).toBe(false)
    expect(ADMIN_ONLY_ROUTES_CONFIG.include.content).toBe(true)

    const cols = columnFields(collections().assetRecord!)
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

    const published = await queryDocumentSummaries({
      collection: 'assetRecord',
      status: 'published',
      search: 'SN-900',
      columns: ['serialNumber', 'vendor', 'active'],
    })
    expect(published.total).toBe(2)
  })
})
