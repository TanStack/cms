import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { adminBasePath } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  resolveRedirect,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import {
  HOST_EMBEDDED_CMS_ROUTES,
  initHostDatabase,
  registerExistingAppCms,
} from '../src/cms.config'
import { definition } from '../src/cms.definition'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-existing-app — Class #3 (Seam S2, S5, S7 non-colonizing boundary)', () => {
  it('passes all 5 S7 gates: embedded admin base path, shared host DB table coexistence, reused host session, legacy URL redirects, and non-staff host user exclusion', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-existing-app-'))
    dirs.push(dataDir)

    // Gate 3: Host DB tables exist before and alongside CMS initialization
    const hostDb = initHostDatabase(dataDir)
    hostDb
      .prepare(
        'INSERT INTO host_accounts (id, email, plan, is_staff) VALUES (?, ?, ?, ?)',
      )
      .run('acct-staff', 'founder@saas.example.com', 'enterprise', 1)
    hostDb
      .prepare(
        'INSERT INTO host_accounts (id, email, plan, is_staff) VALUES (?, ?, ?, ?)',
      )
      .run('acct-customer', 'user@customer.example.com', 'pro', 0)

    registerExistingAppCms({ dataDir })
    const handler = createCmsApiHandler()

    // Gate 1: Admin base path is embedded at `/cms-admin` and public routes are disabled
    expect(adminBasePath()).toBe('/cms-admin')
    const mounted = createRoutes(definition, HOST_EMBEDDED_CMS_ROUTES).children
    const paths = mounted?.map((r) => (r.type === 'route' ? r.path : r.type))
    expect(paths).toContain('/cms-admin/content')
    expect(paths).toContain('/cms-admin/review')
    expect(paths).toContain('/api/cms/v1/$')
    expect(paths).not.toContain('index')
    expect(paths).not.toContain('/$')
    expect(paths).not.toContain('/content')

    // Gate 2: Host staff session authenticates CMS operations without a separate CMS login
    const staffRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/saveDoc', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-host-session': 'acct-staff',
        },
        body: JSON.stringify({
          collection: 'helpArticle',
          id: 'sso-setup',
          doc: {
            title: 'Configuring SAML SSO',
            category: 'security',
            body: 'Follow these steps.',
          },
          publish: true,
        }),
      }),
    )
    expect(staffRes.status).toBe(200)

    // Non-staff SaaS customer session is rejected by the CMS admin API
    const customerRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/listDocumentSummaries', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-host-session': 'acct-customer',
        },
        body: JSON.stringify({ collection: 'helpArticle', status: 'all' }),
      }),
    )
    expect(customerRes.status).toBe(401)

    // Gate 4: Legacy URLs redirect cleanly during content migration
    await commitDocument('redirect', 'red-1', {
      from: '/docs/v0/getting-started',
      to: '/help/sso-setup',
      permanent: true,
      published: true,
    })
    const redirectMatch = await resolveRedirect('/docs/v0/getting-started')
    expect(redirectMatch).toEqual({ to: '/help/sso-setup', status: 301 })

    // Gate 5: Host application table rows remain untouched after CMS writes
    const countRow = hostDb
      .prepare('SELECT COUNT(*) as count FROM host_accounts')
      .get() as { count: number }
    expect(countRow.count).toBe(2)
    hostDb.close()
  })
})
