import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineCms, getCmsConfig } from '@tanstack/cms-core'
import {
  closeStore,
  listPending,
  systemContext,
  listAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { createCmsSearch } from '@tanstack/search-cms'
import { definition as cmsDefinition } from '../src/cms.definition'
import { collectionRuntimes } from '../src/collection-runtime'
import { baseOps } from '../src/operations'
import { readRegistry, withSchemaRegistry } from '../src/schema-registry.server'

let directory: string

async function call<T = unknown>(
  name: string,
  input: unknown,
  role = 'admin',
): Promise<T> {
  return withSchemaRegistry(true, () =>
    invokeAnyOp(name, input, {
      request: new Request('http://localhost/', {
        method: 'POST',
        headers: { origin: 'http://localhost', 'x-role': role },
      }),
    }),
  ) as Promise<T>
}

function build50PageSmbAgencyWxr(): string {
  const items: Array<string> = []

  // ACF field group definition for case_study
  items.push(`
    <item>
      <title>Case Study Fields</title>
      <link>https://legacy-agency.example.com/?post_type=acf-field-group&amp;p=500</link>
      <wp:post_id>500</wp:post_id>
      <wp:post_name>group_case_study</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>acf-field-group</wp:post_type>
      <content:encoded><![CDATA[a:1:{s:8:"location";a:1:{i:0;a:1:{i:0;a:3:{s:5:"param";s:9:"post_type";s:8:"operator";s:2:"==";s:5:"value";s:10:"case_study";}}}}]]></content:encoded>
    </item>
    <item>
      <title>Industry</title>
      <wp:post_id>501</wp:post_id>
      <wp:post_parent>500</wp:post_parent>
      <wp:post_name>field_industry</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>acf-field</wp:post_type>
      <excerpt:encoded><![CDATA[industry]]></excerpt:encoded>
      <content:encoded><![CDATA[a:2:{s:4:"type";s:6:"select";s:7:"choices";a:3:{s:4:"saas";s:4:"SaaS";s:7:"fintech";s:7:"Fintech";s:6:"retail";s:6:"Retail";}}]]></content:encoded>
    </item>
    <item>
      <title>Client Name</title>
      <wp:post_id>502</wp:post_id>
      <wp:post_parent>500</wp:post_parent>
      <wp:post_name>field_client_name</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>acf-field</wp:post_type>
      <excerpt:encoded><![CDATA[client_name]]></excerpt:encoded>
      <content:encoded><![CDATA[a:1:{s:4:"type";s:4:"text";}]]></content:encoded>
    </item>
  `)

  const industries = ['saas', 'fintech', 'retail']

  // 20 Case Studies (custom post type `case_study`), 15 Blog Posts (`post`), 15 Agency Pages (`page`) = 50 total pages
  for (let i = 1; i <= 20; i++) {
    const industry = industries[i % industries.length]!
    const nestedElementor =
      '<div class="elementor-section"><div class="elementor-container"><div class="elementor-column"><div class="elementor-widget-wrap"><div class="elementor-element"><div class="elementor-widget-container">' +
      `<h2>Case Study #${i}: ${industry.toUpperCase()} Transformation</h2><p>We scaled client #${i} revenue by 300% using modern edge architecture and full-funnel design.</p>` +
      '</div></div></div></div></div></div>'
    items.push(`
      <item>
        <title>Case Study ${i} - ${industry.toUpperCase()} Growth</title>
        <link>https://legacy-agency.example.com/portfolio/2024/case-study-${i}/</link>
        <wp:post_id>${100 + i}</wp:post_id>
        <wp:post_date_gmt>2024-06-${String((i % 28) + 1).padStart(2, '0')} 10:00:00</wp:post_date_gmt>
        <wp:post_name>case-study-${i}</wp:post_name>
        <wp:status>publish</wp:status>
        <wp:post_type>case_study</wp:post_type>
        <content:encoded><![CDATA[${nestedElementor}]]></content:encoded>
        <excerpt:encoded><![CDATA[How we helped Client ${i} grow in ${industry}.]]></excerpt:encoded>
        <wp:postmeta>
          <wp:meta_key><![CDATA[industry]]></wp:meta_key>
          <wp:meta_value><![CDATA[${industry}]]></wp:meta_value>
        </wp:postmeta>
        <wp:postmeta>
          <wp:meta_key><![CDATA[client_name]]></wp:meta_key>
          <wp:meta_value><![CDATA[Client Corp ${i}]]></wp:meta_value>
        </wp:postmeta>
        <wp:postmeta>
          <wp:meta_key><![CDATA[_yoast_wpseo_title]]></wp:meta_key>
          <wp:meta_value><![CDATA[Case Study ${i} | Legacy Agency]]></wp:meta_value>
        </wp:postmeta>
        <wp:postmeta>
          <wp:meta_key><![CDATA[_yoast_wpseo_metadesc]]></wp:meta_key>
          <wp:meta_value><![CDATA[Detailed case study ${i} for ${industry} growth and digital transformation with measurable ROI.]]></wp:meta_value>
        </wp:postmeta>
      </item>
    `)
  }

  for (let i = 1; i <= 15; i++) {
    items.push(`
      <item>
        <title>Agency Insight ${i}: Modern Web Engineering</title>
        <link>https://legacy-agency.example.com/2024/05/agency-insight-${i}/</link>
        <wp:post_id>${200 + i}</wp:post_id>
        <wp:post_date_gmt>2024-05-${String(i).padStart(2, '0')} 09:00:00</wp:post_date_gmt>
        <wp:post_name>agency-insight-${i}</wp:post_name>
        <wp:status>publish</wp:status>
        <wp:post_type>post</wp:post_type>
        <content:encoded><![CDATA[<!-- wp:heading {"level":2} --><h2>Engineering Insight ${i}</h2><!-- /wp:heading --><!-- wp:paragraph --><p>Deep dive #${i} into performance, SEO parity, and structured content workflows for modern agencies.</p><!-- /wp:paragraph -->]]></content:encoded>
        <excerpt:encoded><![CDATA[]]></excerpt:encoded>
      </item>
    `)
  }

  for (let i = 1; i <= 15; i++) {
    const isContactPage = i === 1
    const slug = isContactPage ? 'contact-us' : `service-page-${i}`
    const body = isContactPage
      ? `<p>Get in touch with our agency team today.</p>[contact-form-7 id="900" title="Agency Contact"]`
      : `<p>Enterprise agency service offering #${i} tailored for high-growth organizations.</p>`
    items.push(`
      <item>
        <title>${isContactPage ? 'Contact Us' : `Agency Service ${i}`}</title>
        <link>https://legacy-agency.example.com/services/${slug}/</link>
        <wp:post_id>${300 + i}</wp:post_id>
        <wp:post_date_gmt>2024-04-${String(i).padStart(2, '0')} 08:00:00</wp:post_date_gmt>
        <wp:post_name>${slug}</wp:post_name>
        <wp:status>publish</wp:status>
        <wp:post_type>page</wp:post_type>
        <content:encoded><![CDATA[${body}]]></content:encoded>
        <excerpt:encoded><![CDATA[Service overview ${i}]]></excerpt:encoded>
      </item>
    `)
  }

  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:wp="http://wordpress.org/export/1.2/"
>
<channel>
  <title>Legacy SMB Agency</title>
  <link>https://legacy-agency.example.com</link>
  ${items.join('\n')}
</channel>
</rss>`
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'base-wp-evacuate-'))
  defineCms(cmsDefinition, {
    dataDir: directory,
    collections: collectionRuntimes,
    blockTypes: [],
    ops: baseOps,
    events: { dispatch: 'manual' },
    auth: {
      getUser: ({ request }) => ({
        id: 'admin-user',
        role: request.headers.get('x-role') ?? 'admin',
      }),
    },
  })
})

afterEach(async () => {
  await closeStore()
  rmSync(directory, { recursive: true, force: true })
})

describe('SMB Agency 50-Page WordPress Evacuation into app/base', () => {
  it('migrates 50 pages (CPTs, ACF fields, CF7 shortcode), populates @tanstack/search-cms facets, preserves 1:1 SEO redirects, and stages SEO improvements in the Human Review Queue', async () => {
    const wxrXml = build50PageSmbAgencyWxr()
    const result = await call<{
      ok: boolean
      siteTitle: string
      collectionsCreated: Array<string>
      documentsImported: number
      redirectsCreated: number
      skillsInstalled: Array<string>
      stagedReviewCount: number
      facetedSearchCollections: Array<{
        collection: string
        searchableFields: Array<string>
        totalIndexed: number
      }>
      humanReviewReportMarkdown: string
    }>('baseEvacuateWp', {
      wxr: wxrXml,
    })

    // 1. All 50 content entities migrated
    expect(result.ok).toBe(true)
    expect(result.documentsImported).toBe(50)
    expect(result.collectionsCreated).toEqual(
      expect.arrayContaining(['case_study', 'posts', 'pages']),
    )

    // 2. Contact Form 7 shortcode triggered @tanstack/skill-forms-lead-capture
    expect(result.skillsInstalled).toEqual(
      expect.arrayContaining([
        '@tanstack/skill-forms-lead-capture',
        '@tanstack/skill-seo-autonomous',
        '@tanstack/skill-redirects-and-broken-links',
      ]),
    )

    // 3. Verify dynamic collections are published in Base's Schema Registry
    const registry = await readRegistry()
    const publishedNames = registry.entries
      .filter((e) => e.definition !== null)
      .map((e) => e.name)
    expect(publishedNames).toEqual(
      expect.arrayContaining([
        'case_study',
        'posts',
        'pages',
        'redirects',
        'form_submissions',
      ]),
    )

    // 4. Verify documents are queryable and de-souped
    const caseStudies = await withSchemaRegistry(true, () =>
      listAs(systemContext('test'), {
        collection: 'case_study',
        limit: 50,
        populate: false,
      }),
    )
    expect(caseStudies.total).toBe(20)
    const sampleCs = caseStudies.items[0]!.doc
    expect(String(sampleCs.body)).not.toContain('elementor-widget-container')
    expect(['saas', 'fintech', 'retail']).toContain(sampleCs.industry)

    // 5. Verify @tanstack/search-cms faceted search works over evacuated CPT
    expect(result.facetedSearchCollections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'case_study',
          totalIndexed: 20,
        }),
      ]),
    )
    await withSchemaRegistry(true, async () => {
      const rawCollection = getCmsConfig().collections.case_study!
      const searchableCollection = {
        ...rawCollection,
        search: { fields: ['title', 'client_name'] },
        fields: rawCollection.fields.map((f) =>
          f.name === 'industry' ? { ...f, facet: true as const } : f,
        ),
      }
      const searchEngine = createCmsSearch({
        collection: searchableCollection,
        access: systemContext('test', { mode: 'live' }),
      })

      const searchResult = await searchEngine.search({
        text: 'Client',
        facets: ['industry'],
      })
      expect(searchResult.total).toBe(20)
      const industryFacet = searchResult.facetCounts.industry
      expect(industryFacet).toBeDefined()
      const totalFacetCount =
        industryFacet?.reduce((sum, b) => sum + b.count, 0) ?? 0
      expect(totalFacetCount).toBe(20)
    })

    // 6. Verify 1:1 SEO 301 Redirects are persisted in the `redirects` collection
    expect(result.redirectsCreated).toBe(100)
    const redirects = await withSchemaRegistry(true, () =>
      listAs(systemContext('test'), {
        collection: 'redirects',
        limit: 100,
        populate: false,
      }),
    )
    expect(redirects.total).toBe(100)
    const redirectPaths = redirects.items.map((r) => ({
      from: r.doc.sourcePath,
      to: r.doc.destinationUrl,
      code: r.doc.statusCode,
    }))
    expect(redirectPaths).toContainEqual({
      from: '/portfolio/2024/case-study-1',
      to: '/c/case_study/case-study-1',
      code: '301',
    })
    expect(redirectPaths).toContainEqual({
      from: '/2024/05/agency-insight-1',
      to: '/post/agency-insight-1',
      code: '301',
    })

    // 7. Verify Agent-Audited SEO Improvements are staged in the Human Review Queue
    expect(result.stagedReviewCount).toBeGreaterThan(0)
    const pendingReviews = await withSchemaRegistry(true, () => listPending())
    expect(pendingReviews.length).toBe(result.stagedReviewCount)
    expect(pendingReviews.some((p) => p.actor === 'seo-autonomous-agent')).toBe(
      true,
    )
  })

  it('evacuates Fixture 04 (04-roastery-legacy-wp/export.wxr.xml) into a blank app/base Coffee Shop instance', async () => {
    const fixtureWxrPath = resolve(
      import.meta.dirname,
      '../../../packages/cms-migrate-wp/fixtures/04-roastery-legacy-wp/export.wxr.xml',
    )
    const wxrXml = readFileSync(fixtureWxrPath, 'utf8')

    const result = await call<{
      ok: boolean
      siteTitle: string
      collectionsCreated: Array<string>
      documentsImported: number
      redirectsCreated: number
      skillsInstalled: Array<string>
      stagedReviewCount: number
    }>('baseEvacuateWp', {
      wxr: wxrXml,
    })

    expect(result.ok).toBe(true)
    expect(result.siteTitle).toBe('Morning Cup')
    expect(result.collectionsCreated).toEqual(
      expect.arrayContaining([
        'coffee_bean',
        'store_location',
        'menu_item',
        'pages',
        'posts',
      ]),
    )
    expect(result.skillsInstalled).toEqual(
      expect.arrayContaining([
        '@tanstack/skill-forms-lead-capture',
        '@tanstack/skill-faceted-directory',
        '@tanstack/skill-redirects-and-broken-links',
        '@tanstack/skill-seo-autonomous',
      ]),
    )

    // Verify coffee_bean, store_location, 10 brewing posts, and menu_item are queryable in app/base
    const beans = await withSchemaRegistry(true, () =>
      listAs(systemContext('test'), {
        collection: 'coffee_bean',
        limit: 10,
        populate: false,
      }),
    )
    expect(beans.total).toBe(2)

    const locations = await withSchemaRegistry(true, () =>
      listAs(systemContext('test'), {
        collection: 'store_location',
        limit: 10,
        populate: false,
      }),
    )
    expect(locations.total).toBe(2)

    const posts = await withSchemaRegistry(true, () =>
      listAs(systemContext('test'), {
        collection: 'posts',
        limit: 20,
        populate: false,
      }),
    )
    expect(posts.total).toBe(10)

    const menuItems = await withSchemaRegistry(true, () =>
      listAs(systemContext('test'), {
        collection: 'menu_item',
        limit: 10,
        populate: false,
      }),
    )
    expect(menuItems.total).toBe(5)
  })
})
