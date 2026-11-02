import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collections } from '@tanstack/cms-core'
import {
  buildSitemap,
  closeStore,
  commitDocument,
  createPreviewToken,
  verifyPreviewToken,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { columnFields } from '@tanstack/cms-ui-react/tools'
import { registerThemedSmbCms } from '../src/cms.config'
import { SmbBrochurePage } from '../src/theme'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-themed-smb-site — Seam S1 & S6 acceptance tests', () => {
  it('exercises brochure pages, services, contact form intake, preview tokens, SEO sitemap, and S1/S6 separation', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-themed-smb-'))
    dirs.push(dataDir)
    registerThemedSmbCms({ dataDir })
    const handler = createCmsApiHandler()

    // S1: Canned admin column primitives work directly over the SMB collections
    const serviceCols = columnFields(collections().service!)
    expect(serviceCols.map((f) => f.name)).toContain('priceRange')

    // Brochure page with blocks & SEO
    await commitDocument('page', 'home', {
      title: '24/7 Emergency Plumbing',
      slug: 'home',
      blocks: [
        {
          _type: 'hero',
          heading: 'Fast, Licensed Local Plumbers',
          subheading: 'Serving the valley since 1998',
          ctaLabel: 'Request Estimate',
        },
      ],
      seo: {
        metaTitle: 'Oakridge Plumbing — 24/7 Local Service',
        metaDescription: 'Licensed local plumbers.',
      },
      published: true,
    })

    // Contact form intake persisted into `contactInquiry`
    const inquiryRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/createDoc', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-cms-role': 'editor',
        },
        body: JSON.stringify({
          collection: 'contactInquiry',
          id: 'lead-1',
          doc: {
            name: 'Sam Rivera',
            email: 'sam@example.com',
            message: 'Need a water heater inspection this week.',
            published: false,
          },
        }),
      }),
    )
    expect(inquiryRes.status).toBe(200)

    // Live preview token creation and verification
    const preview = await createPreviewToken({
      collection: 'page',
      docId: 'home',
      ttlMs: 300_000,
    })
    const verified = await verifyPreviewToken(preview.token, 'page', 'home')
    expect(verified.ok).toBe(true)
    if (verified.ok) {
      expect(verified.record.collection).toBe('page')
      expect(verified.record.docId).toBe('home')
    }

    // SEO sitemap generation
    const sitemapXml = await buildSitemap(
      'https://oakridge-plumbing.example.com',
    )
    expect(sitemapXml).toContain('https://oakridge-plumbing.example.com/')

    // S6: Public theme component is a pure public renderer
    expect(SmbBrochurePage).toBeTypeOf('function')
  })
})
