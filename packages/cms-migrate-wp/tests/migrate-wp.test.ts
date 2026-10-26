import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collapseAcfFlattenedRepeaters,
  compileRedirects,
  crawlWpRestApi,
  deSoupWpContent,
  evacuateWordPress,
  inferSchemasFromWpEntities,
  maybePhpUnserialize,
  phpUnserialize,
  rehostWpMedia,
} from '../src/index'

const tempDirs: Array<string> = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

// Minimal valid 1x1 PNG bytes for media sniffing tests
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

// Minimal valid MP4 ftyp box header for video sniffing tests
const TINY_MP4 = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
  0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
])

describe('Stage 1: PHP Unserializer & Streaming IR Extraction', () => {
  it('unserializes nested ACF repeater arrays, multi-byte UTF-8 strings, and Yoast meta with 100% fidelity', () => {
    // Nested ACF repeater array: 2 team members with UTF-8 smart quotes & emojis
    const acfRepeaterSerialized =
      'a:2:{i:0;a:3:{s:4:"name";s:14:"Rowan — Lead";s:4:"role";s:7:"Founder";s:6:"active";b:1;}i:1;a:3:{s:4:"name";s:12:"Mina 🌱 UI";s:4:"role";s:8:"Designer";s:6:"active";b:0;}}'

    const unserialized = phpUnserialize(acfRepeaterSerialized)
    expect(unserialized).toEqual([
      { name: 'Rowan — Lead', role: 'Founder', active: true },
      { name: 'Mina 🌱 UI', role: 'Designer', active: false },
    ])

    // Yoast SEO associative array + double-serialized payload
    const yoastMeta =
      'a:3:{s:5:"title";s:18:"Agency Case Study!";s:8:"metadesc";s:28:"How we grew revenue by 310%.";s:7:"noindex";i:0;}'
    expect(maybePhpUnserialize(yoastMeta)).toEqual({
      title: 'Agency Case Study!',
      metadesc: 'How we grew revenue by 310%.',
      noindex: 0,
    })

    // Flattened ACF repeater postmeta reconstruction
    const collapsed = collapseAcfFlattenedRepeaters({
      deliverables: '2',
      _deliverables: 'field_65a001',
      deliverables_0_phase: 'Discovery',
      deliverables_0_hours: 40,
      deliverables_1_phase: 'Migration',
      deliverables_1_hours: 80,
    })
    expect(collapsed.deliverables).toEqual([
      { phase: 'Discovery', hours: 40 },
      { phase: 'Migration', hours: 80 },
    ])
  })

  it('crawls WordPress REST API with pagination and 429 rate-limit backoff', async () => {
    let postCallCount = 0
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/wp-json')) {
        return new Response(
          JSON.stringify({
            name: 'Legacy Agency',
            description: 'Digital Studio',
            url: 'https://legacy-agency.example',
            namespaces: ['wp/v2', 'yoast/v1', 'contact-form-7/v1'],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/wp-json/wp/v2/types')) {
        return new Response(
          JSON.stringify({
            post: { slug: 'post', rest_base: 'posts' },
            page: { slug: 'page', rest_base: 'pages' },
          }),
          { status: 200 },
        )
      }
      if (url.includes('/wp-json/wp/v2/posts')) {
        postCallCount++
        if (postCallCount === 1) {
          return new Response('Rate limited', {
            status: 429,
            headers: { 'retry-after': '0' },
          })
        }
        return new Response(
          JSON.stringify([
            {
              id: 42,
              slug: 'launching-start',
              status: 'publish',
              type: 'post',
              date_gmt: '2026-05-10T12:00:00',
              link: 'https://legacy-agency.example/2026/05/launching-start/',
              title: { rendered: 'Launching on TanStack Start' },
              content: { rendered: '<p>Fast SSR and local-first sync.</p>' },
              excerpt: { rendered: '<p>Why we switched.</p>' },
              yoast_head_json: {
                title: 'Launching on TanStack Start | Legacy Agency',
                description: 'Complete migration guide.',
              },
            },
          ]),
          { status: 200, headers: { 'x-wp-totalpages': '1' } },
        )
      }
      return new Response(JSON.stringify([]), { status: 200 })
    }

    const crawled = await crawlWpRestApi({
      url: 'https://legacy-agency.example',
      fetchFn: mockFetch,
      baseBackoffMs: 1,
    })

    expect(postCallCount).toBe(2)
    expect(crawled.site.title).toBe('Legacy Agency')
    expect(crawled.site.detectedPlugins).toContain('wordpress-seo')
    expect(crawled.site.detectedPlugins).toContain('contact-form-7')
    expect(crawled.entities).toHaveLength(1)
    expect(crawled.entities[0]?.slug).toBe('launching-start')
    expect(crawled.entities[0]?.meta._yoast_wpseo_metadesc).toBe(
      'Complete migration guide.',
    )
  })
})

describe('Stage 2b: De-Souper (Gutenberg, 14-level Elementor Div Soup, Media & Shortcodes)', () => {
  it('collapses 14 levels of Elementor div soup and converts Gutenberg + video embeds into pure Markdown without raw HTML leakage', () => {
    const openDivs = Array.from(
      { length: 14 },
      (_, i) =>
        `<div class="elementor-element elementor-element-${i} elementor-widget-container et_pb_module vc_column_container">`,
    ).join('')
    const closeDivs = '</div>'.repeat(14)

    const pollutedHtml = `
<!-- wp:heading {"level":2} -->
<h2>Agency Portfolio Overview</h2>
<!-- /wp:heading -->

${openDivs}
  <p>We rescued <strong>500+ pages</strong> from legacy PHP templates &amp; page builders.</p>
${closeDivs}

<!-- wp:video -->
<figure class="wp-block-video"><video controls src="https://legacy.example/wp-content/uploads/2026/05/demo-reel.mp4"></video><figcaption>2026 Showreel</figcaption></figure>
<!-- /wp:video -->

<!-- wp:image -->
<figure class="wp-block-image"><img src="https://legacy.example/wp-content/uploads/2026/05/hero.png" alt="Architecture diagram" /></figure>
<!-- /wp:image -->

<!-- wp:paragraph -->
<p>Contact our team below:</p>
<!-- /wp:paragraph -->

[contact-form-7 id="99" title="Contact Us"]
`

    const mediaUrlMap = new Map<string, string>([
      [
        'https://legacy.example/wp-content/uploads/2026/05/demo-reel.mp4',
        '/api/media/reel-123.mp4',
      ],
      [
        'https://legacy.example/wp-content/uploads/2026/05/hero.png',
        '/api/media/hero-456',
      ],
    ])

    const result = deSoupWpContent(pollutedHtml, { mediaUrlMap })

    // 1. Clean Markdown with zero raw HTML tags (react-markdown v10 safe)
    expect(result.markdown).toContain('## Agency Portfolio Overview')
    expect(result.markdown).toContain(
      'We rescued **500+ pages** from legacy PHP templates & page builders.',
    )
    expect(result.markdown).toContain('![Video](/api/media/reel-123.mp4)')
    expect(result.markdown).toContain('*2026 Showreel*')
    expect(result.markdown).toContain(
      '![Architecture diagram](/api/media/hero-456)',
    )
    expect(result.markdown).not.toMatch(/<\/?[a-z][\s\S]*?>/i)

    // 2. Shortcode [contact-form-7 id="99"] transforms into a formEmbed block and triggers forms-lead-capture skill
    const formBlock = result.blocks.find((b) => b._type === 'formEmbed')
    expect(formBlock).toEqual({
      _type: 'formEmbed',
      formSlug: 'contact-us',
      formId: '99',
      title: 'Contact Us',
    })
    expect(result.skillTriggers).toHaveLength(1)
    expect(result.skillTriggers[0]).toMatchObject({
      pluginSlug: 'contact-form-7',
      skillId: '@tanstack/skill-forms-lead-capture',
      attributes: { id: '99', title: 'Contact Us' },
    })
  })
})

describe('Stage 2a, 2c & Stage 3: Schema Inference, Media Re-Hoster & 301 Redirect Compiler', () => {
  it('deduplicates media by SHA-256, sniffs image/video bytes, infers schemas, and compiles 301 redirects', async () => {
    const entities = [
      {
        wpId: 10,
        postType: 'attachment',
        slug: 'hero-png',
        status: 'publish' as const,
        publishedAt: '2026-05-01T00:00:00Z',
        authorEmail: 'admin@agency.example',
        title: 'Hero Image',
        rawContent: '',
        excerpt: '',
        attachmentUrl:
          'https://agency.example/wp-content/uploads/2026/05/hero.png',
        taxonomies: [],
        meta: {},
        legacyPermalink: 'https://agency.example/hero-png',
      },
      {
        wpId: 11,
        postType: 'attachment',
        slug: 'duplicate-png',
        status: 'publish' as const,
        publishedAt: '2026-05-01T00:00:00Z',
        authorEmail: 'admin@agency.example',
        title: 'Duplicate Hero Image',
        rawContent: '',
        excerpt: '',
        attachmentUrl:
          'https://agency.example/wp-content/uploads/2026/05/hero-copy.png',
        taxonomies: [],
        meta: {},
        legacyPermalink: 'https://agency.example/duplicate-png',
      },
      {
        wpId: 20,
        postType: 'case_study',
        slug: 'fintech-replatform',
        status: 'publish' as const,
        publishedAt: '2026-05-02T00:00:00Z',
        authorEmail: 'rowan@agency.example',
        title: 'Fintech Replatform',
        rawContent:
          '<p>Migrated in 2 weeks.</p><video src="https://agency.example/wp-content/uploads/2026/05/clip.mp4"></video>',
        excerpt: 'Zero downtime migration.',
        taxonomies: [
          { domain: 'industry', slug: 'fintech', name: 'Fintech' },
        ],
        meta: {
          _edit_lock: '17100000:1',
          _elementor_data: '[{"id":"junk"}]',
          _thumbnail_id: 10,
          launch_date: '2026-05-02',
          client_Website: 'https://fintech.example',
          metrics: [
            { label: 'LCP', improvement_pct: 68 },
            { label: 'TTFB', improvement_pct: 82 },
          ],
          _yoast_wpseo_title: '%%title%% %%sep%% Agency',
          _yoast_wpseo_metadesc: 'How we replatformed Fintech in 14 days.',
        },
        legacyPermalink:
          'https://agency.example/2026/05/fintech-replatform/',
      },
    ]

    let uploadCalls = 0
    const mediaResult = await rehostWpMedia(entities, {
      loadMediaBytes: async (url) =>
        url.endsWith('.mp4') ? TINY_MP4 : TINY_PNG,
      uploadMediaBytes: async (_bytes, opts) => {
        uploadCalls++
        const ext = opts.hintMime?.includes('mp4') ? 'mp4' : 'png'
        return {
          id: `asset-${uploadCalls}`,
          url: `/api/media/asset-${uploadCalls}`,
          mime: opts.hintMime ?? 'image/png',
          ext,
        }
      },
    })

    // 2 PNG URLs had identical bytes -> only 1 PNG upload + 1 MP4 upload = 2 total uploads!
    expect(uploadCalls).toBe(2)
    expect(mediaResult.assets).toHaveLength(3)
    expect(mediaResult.assets.filter((a) => a.deduplicated)).toHaveLength(1)
    expect(
      mediaResult.urlMap.get(
        'https://agency.example/wp-content/uploads/2026/05/clip.mp4',
      ),
    ).toBe('/api/media/asset-2.mp4')

    const inferred = inferSchemasFromWpEntities(entities)
    expect(inferred.collections).toHaveLength(1)
    const caseStudyCol = inferred.collections[0]!
    expect(caseStudyCol.collectionName).toBe('case_study')
    const fieldNames = caseStudyCol.fields.map((f) => f.name)
    expect(fieldNames).not.toContain('_edit_lock')
    expect(fieldNames).not.toContain('_elementor_data')
    expect(fieldNames).toContain('launch_date')
    expect(fieldNames).toContain('metrics')
    expect(fieldNames).toContain('industry')

    const launchDateField = caseStudyCol.fields.find(
      (f) => f.name === 'launch_date',
    )
    expect(launchDateField?.type).toBe('date')

    const metricsField = caseStudyCol.fields.find((f) => f.name === 'metrics')
    expect(metricsField?.type).toBe('array')
    expect(metricsField?.fields?.map((f) => f.name)).toEqual([
      'label',
      'improvement_pct',
    ])

    const redirects = compileRedirects(entities)
    expect(redirects).toEqual([
      {
        from: '/2026/05/fintech-replatform/',
        to: '/c/case_study/fintech-replatform',
        statusCode: 301,
        permanent: true,
        wpId: 20,
        postType: 'case_study',
      },
      {
        from: '/2026/05/fintech-replatform',
        to: '/c/case_study/fintech-replatform',
        statusCode: 301,
        permanent: true,
        wpId: 20,
        postType: 'case_study',
      },
    ])
  })

  it('runs the full evacuateWordPress pipeline and emits code-mode artifacts', async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), 'wp-evac-out-'))
    tempDirs.push(outDir)

    const sampleWxrPath = path.resolve(
      import.meta.dirname,
      '../../../examples/wordpress-before/export.wxr.xml',
    )

    const result = await evacuateWordPress({
      wxr: sampleWxrPath,
      outDir,
      target: 'code',
      installSkills: true,
    })

    expect(result.site.title).toBe('The Garden Path')
    expect(result.documents.length).toBeGreaterThanOrEqual(6)
    expect(result.redirects.length).toBeGreaterThanOrEqual(5)
    expect(existsSync(path.join(outDir, 'wp-ir.jsonl'))).toBe(true)
    expect(existsSync(path.join(outDir, 'cms.config.ts'))).toBe(true)
    expect(existsSync(path.join(outDir, 'redirects.json'))).toBe(true)
    expect(existsSync(path.join(outDir, 'MIGRATION_REVIEW_REPORT.md'))).toBe(
      true,
    )
    expect(
      readFileSync(path.join(outDir, 'MIGRATION_REVIEW_REPORT.md'), 'utf8'),
    ).toContain('The Garden Path')
  })
})
