import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { crawlWpRestApi, phpUnserialize } from '../src/index'
import {
  buildExpectedSnapshot,
  phpSerialize,
  runDeterministicEvacuation,
} from '../fixtures/generate-fixtures'
import type { ExpectedCmsSnapshot } from '../fixtures/generate-fixtures'

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures')

describe('WordPress Evacuation Test Corpus & Fixture Generator', () => {
  it('round-trips phpSerialize() and phpUnserialize() across UTF-8, nested repeaters, and primitives', () => {
    const payload = {
      title: 'Morning Cup — Café & Roastery ☕',
      active: true,
      disabled: false,
      count: 42,
      empty: null,
      repeaters: [
        { phase: 'Discovery & Audit', hours: 40 },
        { phase: 'Edge Cutover 🚀', hours: 120 },
      ],
    }

    const serialized = phpSerialize(payload)
    expect(phpUnserialize(serialized)).toEqual(payload)
  })

  it('evacuates vendor/wp-theme-unit-test.xml covering edge-case titles, tables, hierarchy, and drafts', async () => {
    const vendorWxrPath = path.join(
      FIXTURES_DIR,
      'vendor',
      'wp-theme-unit-test.xml',
    )
    const result = await runDeterministicEvacuation(vendorWxrPath)

    expect(result.site.title).toBe('Theme Unit Test')
    expect(result.documents).toHaveLength(5)

    const formattingPost = result.documents.find(
      (d) => d.id === 'markup-html-tags-and-formatting',
    )
    expect(formattingPost).toBeDefined()
    expect(String(formattingPost?.doc.body)).toContain(
      '## Headings & Typography',
    )
    expect(String(formattingPost?.doc.body)).toContain('| Division | Q1 | Q2 |')
    expect(String(formattingPost?.doc.body)).toContain(
      '> Single line blockquote with smart quotes — “Stay hungry, stay foolish.”',
    )
    expect(String(formattingPost?.doc.body)).not.toMatch(/<\/?[a-z][\s\S]*?>/i)

    const specialCharsPost = result.documents.find(
      (d) => d.id === 'markup-title-with-special-characters',
    )
    expect(specialCharsPost?.doc.title).toContain('~`!@#$%^&*()-_=+{}[]/')

    const draftPost = result.documents.find(
      (d) => d.id === 'edge-case-draft-post',
    )
    expect(draftPost?.status).toBe('draft')
    expect(draftPost?.doc.published).toBe(false)

    // Hierarchical child page 301 redirect
    expect(result.redirects).toContainEqual(
      expect.objectContaining({
        from: '/level-1-parent-page/level-2-child-page/',
        to: '/p/level-2-child-page',
        statusCode: 301,
      }),
    )
  })

  it.each([
    '01-agency-elementor-cf7',
    '02-editorial-gutenberg-yoast',
    '03-acf-directory-facetwp',
    '04-roastery-legacy-wp',
  ])(
    'matches expected-cms-snapshot.json deterministically for %s',
    async (archetypeDir) => {
      const dirPath = path.join(FIXTURES_DIR, archetypeDir)
      const wxrPath = path.join(dirPath, 'export.wxr.xml')
      const expectedSnapshot = JSON.parse(
        readFileSync(path.join(dirPath, 'expected-cms-snapshot.json'), 'utf8'),
      ) as ExpectedCmsSnapshot

      const result = await runDeterministicEvacuation(wxrPath)
      const actualSnapshot = buildExpectedSnapshot(result)

      expect(actualSnapshot).toEqual(expectedSnapshot)
    },
  )

  it('Fixture 01 (01-agency-elementor-cf7): handles 15-deep Elementor dual-storage, CF7 _form -> quote_requests schema, and Yoast variables', async () => {
    const wxrPath = path.join(
      FIXTURES_DIR,
      '01-agency-elementor-cf7',
      'export.wxr.xml',
    )
    const result = await runDeterministicEvacuation(wxrPath)

    // 1. CF7 #42 `_form` parsed into typed `quote_requests` collection
    const quoteRequestsCol = result.inferredSchemas.collections.find(
      (c) => c.collectionName === 'quote_requests',
    )
    expect(quoteRequestsCol).toBeDefined()
    expect(quoteRequestsCol?.fields.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        'your_name',
        'your_email',
        'service',
        'your_message',
      ]),
    )
    const serviceField = quoteRequestsCol?.fields.find(
      (f) => f.name === 'service',
    )
    expect(serviceField?.options).toEqual(['Web Design', 'SEO'])

    // 2. Elementor dual-storage CTA button extracted & 15-deep div soup stripped
    const homePage = result.documents.find((d) => d.id === 'home')
    expect(String(homePage?.doc.body)).toContain(
      '[Explore Our Engineering Process](/services)',
    )
    expect(String(homePage?.doc.body)).not.toContain('elementor-')

    // 3. Yoast template variables interpolated (`%%title%% %%sep%% %%sitename%%`)
    const homeSeo = homePage?.doc.seo as Record<string, unknown>
    expect(homeSeo.metaTitle).toBe(
      'Home — Digital Product Studio · Apex Digital Studio',
    )
  })

  it('Fixture 01 (01-agency-elementor-cf7): verifies REST API snapshot parity', async () => {
    const restSnapshotPath = path.join(
      FIXTURES_DIR,
      '01-agency-elementor-cf7',
      'rest-api-snapshot.json',
    )
    const snapshot = JSON.parse(
      readFileSync(restSnapshotPath, 'utf8'),
    ) as Record<string, unknown>

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/wp-json')) {
        return new Response(JSON.stringify(snapshot.root), { status: 200 })
      }
      if (url.includes('/wp-json/wp/v2/types')) {
        return new Response(JSON.stringify(snapshot.types), { status: 200 })
      }
      if (url.includes('/wp-json/wp/v2/categories')) {
        return new Response(JSON.stringify(snapshot.categories), {
          status: 200,
          headers: { 'x-wp-totalpages': '1' },
        })
      }
      if (url.includes('/wp-json/wp/v2/tags')) {
        return new Response(JSON.stringify(snapshot.tags), {
          status: 200,
          headers: { 'x-wp-totalpages': '1' },
        })
      }
      if (url.includes('/wp-json/wp/v2/media')) {
        return new Response(JSON.stringify(snapshot.media), {
          status: 200,
          headers: { 'x-wp-totalpages': '1' },
        })
      }
      if (url.includes('/wp-json/wp/v2/pages')) {
        return new Response(JSON.stringify(snapshot.pages), {
          status: 200,
          headers: { 'x-wp-totalpages': '1' },
        })
      }
      if (url.includes('/wp-json/wp/v2/posts')) {
        return new Response(JSON.stringify(snapshot.posts), {
          status: 200,
          headers: { 'x-wp-totalpages': '1' },
        })
      }
      if (url.includes('/wp-json/wp/v2/testimonial')) {
        return new Response(JSON.stringify(snapshot.testimonial), {
          status: 200,
          headers: { 'x-wp-totalpages': '1' },
        })
      }
      if (url.includes('/wp-json/wp/v2/case_study')) {
        return new Response(JSON.stringify(snapshot.case_study), {
          status: 200,
          headers: { 'x-wp-totalpages': '1' },
        })
      }
      return new Response(JSON.stringify([]), { status: 200 })
    }

    const crawled = await crawlWpRestApi({
      url: 'https://apexstudio.example',
      fetchFn: mockFetch,
    })

    expect(crawled.site.title).toBe('Apex Digital Studio')
    expect(crawled.site.detectedPlugins).toEqual(
      expect.arrayContaining([
        'wordpress-seo',
        'contact-form-7',
        'advanced-custom-fields',
      ]),
    )
    const caseStudy = crawled.entities.find(
      (e) => e.slug === 'vanguard-pay-replatform',
    )
    expect(caseStudy).toBeDefined()
    expect(caseStudy?.meta.client_name).toBe('Vanguard Pay')
    expect(caseStudy?.meta.deliverables).toEqual([
      { phase: 'Architecture & Schema Design', hours: 120 },
      { phase: 'Zero-Downtime Edge Cutover', hours: 160 },
    ])
  })

  it('Fixture 02 (02-editorial-gutenberg-yoast): handles date-prefixed 301 redirects, video sniffing, and Gutenberg columns', async () => {
    const wxrPath = path.join(
      FIXTURES_DIR,
      '02-editorial-gutenberg-yoast',
      'export.wxr.xml',
    )
    const result = await runDeterministicEvacuation(wxrPath)

    const post = result.documents.find((d) => d.id === 'why-php-is-dying')
    expect(post).toBeDefined()
    expect(String(post?.doc.body)).toContain(
      '**Legacy PHP Plugins**: Mutate global state on every request.',
    )
    expect(String(post?.doc.body)).toContain(
      '**TanStack Integration Skills**: Audited TypeScript schemas and durable outbox events.',
    )
    expect(String(post?.doc.body)).toMatch(
      /!\[Video\]\(\/api\/media\/.+\.mp4\)/,
    )

    expect(result.redirects).toContainEqual(
      expect.objectContaining({
        from: '/2023/11/14/why-php-is-dying/',
        to: '/post/why-php-is-dying',
        statusCode: 301,
      }),
    )
  })

  it('Fixture 03 (03-acf-directory-facetwp): reassembles flattened ACF repeaters, resolves serialized agent relationships, and wires faceted search', async () => {
    const wxrPath = path.join(
      FIXTURES_DIR,
      '03-acf-directory-facetwp',
      'export.wxr.xml',
    )
    const result = await runDeterministicEvacuation(wxrPath)

    const penthouse = result.documents.find(
      (d) => d.id === 'pier-9-glass-penthouse',
    )
    expect(penthouse).toBeDefined()
    expect(penthouse?.doc.amenities).toEqual([
      { name: 'Pool', icon: 'water' },
      { name: 'EV Charger', icon: 'bolt' },
    ])
    expect(penthouse?.doc.agents).toEqual(['sarah-jenkins', 'marcus-chen'])
    expect(result.detectedSkills.map((s) => s.id)).toContain(
      '@tanstack/skill-faceted-directory',
    )
  })

  it('Fixture 04 (04-roastery-legacy-wp): reconstructs coffee_bean, store_location, 10 brewing posts, WPForms catering page, and menu_item collections', async () => {
    const wxrPath = path.join(
      FIXTURES_DIR,
      '04-roastery-legacy-wp',
      'export.wxr.xml',
    )
    const result = await runDeterministicEvacuation(wxrPath)

    const colNames = result.inferredSchemas.collections.map(
      (c) => c.collectionName,
    )
    expect(colNames).toEqual(
      expect.arrayContaining([
        'coffee_bean',
        'store_location',
        'menu_item',
        'pages',
        'posts',
      ]),
    )

    const brewingPosts = result.documents.filter(
      (d) => d.collection === 'posts',
    )
    expect(brewingPosts).toHaveLength(10)

    const yirgacheffe = result.documents.find(
      (d) =>
        d.collection === 'coffee_bean' && d.id === 'yirgacheffe-halo-beriti',
    )
    expect(yirgacheffe?.doc).toMatchObject({
      origin: 'Ethiopia',
      roast_level: 'light',
      tasting_notes: 'Jasmine, Bergamot, White Peach',
      price_cents: 2100,
    })

    const menuItems = result.documents.filter(
      (d) => d.collection === 'menu_item',
    )
    expect(menuItems.map((p) => p.id)).toEqual([
      'beans',
      'oat-latte',
      'espresso',
      'croissant',
      'muffin',
    ])
    expect(result.detectedSkills.map((s) => s.id)).toContain(
      '@tanstack/skill-forms-lead-capture',
    )
  })
})
