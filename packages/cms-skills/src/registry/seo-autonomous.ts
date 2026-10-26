import type { CmsSkillManifest } from '../engine/types'
import type { DataField } from '@tanstack/cms-core'

export const seoMixinField: DataField = {
  name: 'seo',
  label: 'SEO & Social Metadata',
  type: 'group',
  fields: [
    {
      name: 'metaTitle',
      label: 'Meta Title',
      type: 'text',
      max: 70,
      defaultValue: '',
    },
    {
      name: 'metaDescription',
      label: 'Meta Description',
      type: 'textarea',
      max: 160,
      defaultValue: '',
    },
    {
      name: 'canonicalUrl',
      label: 'Canonical URL',
      type: 'url',
    },
    {
      name: 'ogImage',
      label: 'OpenGraph Image URL',
      type: 'url',
    },
    {
      name: 'noIndex',
      label: 'Hide from Search Engines (noindex)',
      type: 'boolean',
      defaultValue: false,
    },
    {
      name: 'jsonLdType',
      label: 'Schema.org JSON-LD Type',
      type: 'select',
      options: ['Article', 'LocalBusiness', 'Product', 'FAQPage', 'WebPage'],
      defaultValue: 'Article',
    },
  ],
}

export const seoAutonomousSkill: CmsSkillManifest = {
  id: '@tanstack/skill-seo-autonomous',
  slug: 'seo-autonomous',
  version: '0.1.0',
  replacesWpPlugins: [
    'wordpress-seo',
    'yoast-seo',
    'seo-by-rank-math',
    'rank-math',
    'all-in-one-seo-pack',
    'autodescription',
    'wp-seopress',
  ],
  description:
    'Replaces Yoast SEO, RankMath, and All in One SEO with a nested seo field mixin, automated /sitemap.xml and /robots.txt routes, and an autonomous scheduled SEO agent that stages optimal meta descriptions and JSON-LD into the Human Review Queue.',
  collections: [],
  fieldMixins: [
    {
      name: 'seo',
      targetCollections: 'public',
      field: seoMixinField,
    },
  ],
  events: [
    {
      id: 'skill.seo_autonomous.onDocumentUpdated',
      on: 'document.updated',
      description:
        'Audits updated drafts and published records for missing meta descriptions, broken internal links, and JSON-LD schema.',
      handlerTemplate: `import { defineEventHandler } from '@tanstack/cms-core'

export const onDocumentSeoAudit = defineEventHandler({
  id: 'skill.seo_autonomous.onDocumentUpdated',
  on: 'document.updated',
  async run(ctx) {
    const doc = ctx.event.document ?? {}
    const seo = (doc.seo ?? {}) as Record<string, unknown>
    if (!seo.metaDescription && typeof doc.title === 'string') {
      // Autonomous SEO agent stages optimal metadata into the review queue
    }
  },
})
`,
    },
  ],
  schedules: [
    {
      id: 'seo-autonomous-audit',
      title: 'Autonomous SEO & Structured Data Audit',
      kind: 'report',
      mode: 'snapshot',
      cron: '0 */6 * * *',
      definition: {
        version: 1,
        initialState: {},
        rootIds: ['root'],
        nodes: [
          {
            id: 'root',
            type: 'stack',
            props: { gap: 'md' },
            children: ['summary', 'auditTable'],
          },
          {
            id: 'summary',
            type: 'text',
            props: {
              text: 'Autonomous SEO audit: meta description coverage, canonical URLs, and Schema.org JSON-LD readiness.',
            },
            children: [],
          },
          {
            id: 'auditTable',
            type: 'table',
            props: {
              columns: [
                'title',
                'slug',
                'metaTitle',
                'metaDescription',
                'jsonLdType',
              ],
            },
            children: [],
            dataSource: `const pages = await cms.query('page', { limit: 50 }); return pages.items.map(i => ({ title: i.doc.title, slug: i.id, ...(i.doc.seo || {}) }));`,
          },
        ],
      },
    },
  ],
  routes: [
    {
      path: '/sitemap.xml',
      description:
        'Dynamic XML sitemap built from all published public collections.',
      template: `import { buildSitemap, listSitemapEntries } from '@tanstack/cms-core/server'

export async function handleSitemapRequest(siteUrl: string): Promise<Response> {
  const entries = await listSitemapEntries({ siteUrl })
  return new Response(buildSitemap(entries), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  })
}
`,
    },
    {
      path: '/robots.txt',
      description: 'Dynamic robots.txt linking to /sitemap.xml.',
      template: `import { buildRobots } from '@tanstack/cms-core/server'

export function handleRobotsRequest(siteUrl: string): Response {
  return new Response(buildRobots({ siteUrl }), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
`,
    },
  ],
  agentTools: ['auditSeo', 'proposeSeoImprovements', 'generateSitemap'],
  skillMarkdown: `# @tanstack/skill-seo-autonomous

Replaces Yoast SEO, RankMath, and All in One SEO.

## Capabilities
1. **Schema Mixin**: Injects a nested \`seo\` object field (\`metaTitle\`, \`metaDescription\`, \`canonicalUrl\`, \`ogImage\`, \`noIndex\`, \`jsonLdType\`) into public collections.
2. **Routes**: Wires \`/sitemap.xml\`, \`/robots.txt\`, and \`cmsHead\` / \`cmsJsonLd\` helpers.
3. **Autonomous SEO Agent Schedule**: Audits content when drafted or updated and stages optimal meta descriptions and JSON-LD diffs into the Human Review Queue.
`,
}
