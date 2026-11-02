import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  closeStore,
  commitDocument,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import {
  crossTenantAuditLog,
  registerMultiTenantFleetCms,
} from '../src/cms.config'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tenantReq(actorHeader: string): Request {
  return new Request('http://localhost/api/cms/v1/ops/op', {
    headers: { 'x-tenant-actor': actorHeader },
  })
}

describe('starter-multi-tenant-fleet — Class #9 (Seam S4 & S8 cross-tenant leak suite)', () => {
  it('isolates two tenants at the query layer across reads, search, and media, and provisions a third tenant from template with audited super-admin access', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-multi-tenant-'))
    dirs.push(dataDir)
    registerMultiTenantFleetCms({ dataDir })

    // Provision Tenant A and Tenant B as super-admin
    await invokeAnyOp(
      'provisionTenantFromTemplate',
      {
        tenantId: 'tenant-a',
        domain: 'alpha-dental.example.com',
        theme: 'clinic-clean',
      },
      { request: tenantReq('super-admin') },
    )
    await invokeAnyOp(
      'provisionTenantFromTemplate',
      {
        tenantId: 'tenant-b',
        domain: 'beta-bakery.example.com',
        theme: 'warm-bread',
      },
      { request: tenantReq('super-admin') },
    )

    // Seed secret page & media in Tenant B
    await commitDocument('tenantPage', 'tenant-b--secret-recipe', {
      tenantId: 'tenant-b',
      title: 'Beta Bakery Secret Sourdough Formula',
      slug: 'secret-formula',
      body: 'Hydration 82%',
      published: true,
    })
    await commitDocument('tenantAsset', 'asset-b-logo', {
      tenantId: 'tenant-b',
      filename: 'beta-logo.png',
      url: 'https://cdn.example.com/tenant-b/beta-logo.png',
      published: true,
    })

    // 1. S8: Tenant A listing only sees Tenant A's pages
    const listA = (await invokeAnyOp(
      'listTenantPages',
      {},
      { request: tenantReq('tenant:tenant-a') },
    )) as { items: Array<{ id: string }> }
    expect(listA.items.map((i) => i.id)).toEqual(['tenant-a--home'])

    // 2. S8: Tenant A passing `targetTenantId: 'tenant-b'` is rejected with FORBIDDEN
    await expect(
      invokeAnyOp(
        'listTenantPages',
        { targetTenantId: 'tenant-b' },
        { request: tenantReq('tenant:tenant-a') },
      ),
    ).rejects.toThrow(/Cross-tenant access denied/)

    // 3. S8: Tenant A guessing Tenant B's document ID (`tenant-b--secret-recipe`) gets NOT_FOUND
    await expect(
      invokeAnyOp(
        'readTenantPage',
        { pageId: 'tenant-b--secret-recipe' },
        { request: tenantReq('tenant:tenant-a') },
      ),
    ).rejects.toThrow(/Page not found in tenant/)

    // 4. S8: Tenant A FTS search for Tenant B's unique keyword ("Sourdough") returns 0 results
    const searchFromA = (await invokeAnyOp(
      'listTenantPages',
      { search: 'Sourdough' },
      { request: tenantReq('tenant:tenant-a') },
    )) as { items: Array<unknown> }
    expect(searchFromA.items).toHaveLength(0)

    // 5. S8: Tenant A media listing cannot see Tenant B's assets
    const mediaFromA = (await invokeAnyOp(
      'listTenantAssets',
      {},
      { request: tenantReq('tenant:tenant-a') },
    )) as { items: Array<unknown> }
    expect(mediaFromA.items).toHaveLength(0)

    // 6. Tenant A cannot provision a new tenant
    await expect(
      invokeAnyOp(
        'provisionTenantFromTemplate',
        { tenantId: 'tenant-c', domain: 'gamma.example.com' },
        { request: tenantReq('tenant:tenant-a') },
      ),
    ).rejects.toThrow(/Forbidden/)

    // 7. Super-admin provisions a third tenant (`tenant-c`) from template, and cross-tenant actions are audited
    const third = (await invokeAnyOp(
      'provisionTenantFromTemplate',
      { tenantId: 'tenant-c', domain: 'gamma-law.example.com' },
      { request: tenantReq('super-admin') },
    )) as { provisioned: boolean; tenantId: string }
    expect(third.provisioned).toBe(true)
    expect(
      crossTenantAuditLog.some((e) => e.targetTenantId === 'tenant-c'),
    ).toBe(true)
  })
})
