import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { evacuateWordPress } from '../src/pipeline'
import type { EvacuateWpResult } from '../src/types'

/**
 * Deterministic PHP `serialize()` encoder supporting primitives, UTF-8 strings
 * (with byte-accurate lengths), indexed arrays, and associative objects.
 */
export function phpSerialize(value: unknown): string {
  if (value === null || value === undefined) {
    return 'N;'
  }
  if (typeof value === 'boolean') {
    return `b:${value ? 1 : 0};`
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return `i:${value};`
    }
    return `d:${value};`
  }
  if (typeof value === 'string') {
    const byteLen = Buffer.byteLength(value, 'utf8')
    return `s:${byteLen}:"${value}";`
  }
  if (Array.isArray(value)) {
    const entries = value
      .map((item, idx) => `${phpSerialize(idx)}${phpSerialize(item)}`)
      .join('')
    return `a:${value.length}:{${entries}}`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    const serializedEntries = entries
      .map(([k, v]) => {
        const keyToken = /^\d+$/.test(k)
          ? phpSerialize(Number.parseInt(k, 10))
          : phpSerialize(k)
        return `${keyToken}${phpSerialize(v)}`
      })
      .join('')
    return `a:${entries.length}:{${serializedEntries}}`
  }
  return 'N;'
}

export interface WxrAuthorSpec {
  id: number
  login: string
  email: string
  displayName: string
}

export interface WxrTermSpec {
  id: number
  domain: 'category' | 'post_tag' | string
  slug: string
  name: string
  parent?: string
}

export interface WxrItemSpec {
  wpId: number
  title: string
  slug: string
  postType: string
  status?: 'publish' | 'draft' | 'future' | 'private' | 'inherit'
  creator?: string
  publishedAtGmt?: string
  legacyPermalink: string
  parentWpId?: number
  attachmentUrl?: string
  excerpt?: string
  content?: string
  taxonomies?: Array<{ domain: string; slug: string; name: string }>
  meta?: Record<string, unknown>
}

export interface WxrSiteSpec {
  title: string
  link: string
  description: string
  pubDate?: string
  authors: Array<WxrAuthorSpec>
  terms?: Array<WxrTermSpec>
  items: Array<WxrItemSpec>
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function cdata(text: string): string {
  return `<![CDATA[${text.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`
}

/**
 * Deterministic WXR 1.2 XML generator.
 * Automatically serializes non-primitive `meta` values using `phpSerialize()`.
 */
export function buildWxrXml(spec: WxrSiteSpec): string {
  const lines: Array<string> = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"',
    '  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"',
    '  xmlns:content="http://purl.org/rss/1.0/modules/content/"',
    '  xmlns:wfw="http://wellformedweb.org/CommentAPI/"',
    '  xmlns:dc="http://purl.org/dc/elements/1.1/"',
    '  xmlns:wp="http://wordpress.org/export/1.2/">',
    '<channel>',
    `  <title>${escapeXml(spec.title)}</title>`,
    `  <link>${escapeXml(spec.link)}</link>`,
    `  <description>${escapeXml(spec.description)}</description>`,
    `  <pubDate>${escapeXml(spec.pubDate ?? 'Mon, 05 Oct 2026 12:00:00 +0000')}</pubDate>`,
    '  <language>en-US</language>',
    '  <wp:wxr_version>1.2</wp:wxr_version>',
    `  <wp:base_site_url>${escapeXml(spec.link)}</wp:base_site_url>`,
    `  <wp:base_blog_url>${escapeXml(spec.link)}</wp:base_blog_url>`,
    '',
  ]

  for (const author of spec.authors) {
    lines.push(
      '  <wp:author>',
      `    <wp:author_id>${author.id}</wp:author_id>`,
      `    <wp:author_login>${cdata(author.login)}</wp:author_login>`,
      `    <wp:author_email>${cdata(author.email)}</wp:author_email>`,
      `    <wp:author_display_name>${cdata(author.displayName)}</wp:author_display_name>`,
      '  </wp:author>',
    )
  }

  for (const term of spec.terms ?? []) {
    if (term.domain === 'category') {
      lines.push(
        '  <wp:category>',
        `    <wp:term_id>${term.id}</wp:term_id>`,
        `    <wp:category_nicename>${escapeXml(term.slug)}</wp:category_nicename>`,
        `    <wp:category_parent>${escapeXml(term.parent ?? '')}</wp:category_parent>`,
        `    <wp:cat_name>${cdata(term.name)}</wp:cat_name>`,
        '  </wp:category>',
      )
    } else if (term.domain === 'post_tag') {
      lines.push(
        '  <wp:tag>',
        `    <wp:term_id>${term.id}</wp:term_id>`,
        `    <wp:tag_slug>${escapeXml(term.slug)}</wp:tag_slug>`,
        `    <wp:tag_name>${cdata(term.name)}</wp:tag_name>`,
        '  </wp:tag>',
      )
    } else {
      lines.push(
        '  <wp:term>',
        `    <wp:term_id>${term.id}</wp:term_id>`,
        `    <wp:term_taxonomy>${escapeXml(term.domain)}</wp:term_taxonomy>`,
        `    <wp:term_slug>${escapeXml(term.slug)}</wp:term_slug>`,
        `    <wp:term_parent>${escapeXml(term.parent ?? '')}</wp:term_parent>`,
        `    <wp:term_name>${cdata(term.name)}</wp:term_name>`,
        '  </wp:term>',
      )
    }
  }

  for (const item of spec.items) {
    lines.push(
      '',
      '  <item>',
      `    <title>${escapeXml(item.title)}</title>`,
      `    <link>${escapeXml(item.legacyPermalink)}</link>`,
      `    <dc:creator>${cdata(item.creator ?? spec.authors[0]?.login ?? 'admin')}</dc:creator>`,
      `    <wp:post_id>${item.wpId}</wp:post_id>`,
      `    <wp:post_date_gmt>${escapeXml(item.publishedAtGmt ?? '2026-05-10 12:00:00')}</wp:post_date_gmt>`,
      `    <wp:post_name>${escapeXml(item.slug)}</wp:post_name>`,
      `    <wp:post_type>${escapeXml(item.postType)}</wp:post_type>`,
      `    <wp:status>${escapeXml(item.status ?? 'publish')}</wp:status>`,
    )

    if (item.parentWpId !== undefined) {
      lines.push(`    <wp:post_parent>${item.parentWpId}</wp:post_parent>`)
    }
    if (item.attachmentUrl) {
      lines.push(
        `    <wp:attachment_url>${escapeXml(item.attachmentUrl)}</wp:attachment_url>`,
      )
    }

    for (const tax of item.taxonomies ?? []) {
      lines.push(
        `    <category domain="${escapeXml(tax.domain)}" nicename="${escapeXml(tax.slug)}">${cdata(tax.name)}</category>`,
      )
    }

    lines.push(
      `    <excerpt:encoded>${cdata(item.excerpt ?? '')}</excerpt:encoded>`,
      `    <content:encoded>${cdata(item.content ?? '')}</content:encoded>`,
    )

    for (const [metaKey, metaVal] of Object.entries(item.meta ?? {})) {
      const serialized =
        typeof metaVal === 'string' ||
        typeof metaVal === 'number' ||
        typeof metaVal === 'boolean'
          ? String(metaVal)
          : phpSerialize(metaVal)
      lines.push(
        '    <wp:postmeta>',
        `      <wp:meta_key>${escapeXml(metaKey)}</wp:meta_key>`,
        `      <wp:meta_value>${cdata(serialized)}</wp:meta_value>`,
        '    </wp:postmeta>',
      )
    }

    lines.push('  </item>')
  }

  lines.push('</channel>', '</rss>', '')
  return lines.join('\n')
}

function wrapElementorDivSoup(innerHtml: string, depth = 15): string {
  const classes = [
    'elementor-section elementor-top-section',
    'elementor-container elementor-column-gap-default',
    'elementor-row',
    'elementor-column elementor-col-100',
    'elementor-column-wrap elementor-element-populated',
    'elementor-widget-wrap',
    'elementor-element elementor-widget',
    'elementor-widget-container',
    'et_pb_section et_pb_section_0',
    'et_pb_row et_pb_row_0',
    'et_pb_column et_pb_column_4_4',
    'et_pb_module et_pb_text',
    'vc_row wpb_row vc_row-fluid',
    'vc_column_container vc_col-sm-12',
    'wp-block-group__inner-container',
  ]
  const openTags = Array.from(
    { length: depth },
    (_, i) => `<div class="${classes[i % classes.length]}">`,
  ).join('')
  const closeTags = '</div>'.repeat(depth)
  return `${openTags}${innerHtml}${closeTags}`
}

export interface ExpectedCmsSnapshot {
  site: {
    title: string
    link: string
    detectedPlugins: Array<string>
  }
  entitiesCount: number
  collections: Array<{
    postType: string
    collectionName: string
    label: string
    routePrefix: string
    fieldNames: Array<string>
  }>
  documents: Array<{
    collection: string
    id: string
    wpId: number
    legacyPermalink: string
    newRoutePath: string
    status: string
    doc: Record<string, unknown>
  }>
  redirects: Array<{
    from: string
    to: string
    statusCode: number
    wpId: number
    postType: string
  }>
  detectedSkills: Array<string>
  seoAuditProposalsCount: number
}

export function buildExpectedSnapshot(
  result: EvacuateWpResult,
): ExpectedCmsSnapshot {
  return {
    site: {
      title: result.site.title,
      link: result.site.link,
      detectedPlugins: [...result.site.detectedPlugins].sort(),
    },
    entitiesCount: result.entitiesCount,
    collections: result.inferredSchemas.collections.map((c) => ({
      postType: c.postType,
      collectionName: c.collectionName,
      label: c.label,
      routePrefix: c.routePrefix,
      fieldNames: c.fields.map((f) => f.name),
    })),
    documents: result.documents.map((d) => ({
      collection: d.collection,
      id: d.id,
      wpId: d.wpId,
      legacyPermalink: d.legacyPermalink,
      newRoutePath: d.newRoutePath,
      status: d.status,
      doc: d.doc,
    })),
    redirects: result.redirects.map((r) => ({
      from: r.from,
      to: r.to,
      statusCode: r.statusCode,
      wpId: r.wpId,
      postType: r.postType,
    })),
    detectedSkills: result.detectedSkills.map((s) => s.id).sort(),
    seoAuditProposalsCount: result.seoAuditProposals.length,
  }
}

// ============================================================================
// Vendor Fixture: Official WordPress/theme-test-data WXR Snapshot
// ============================================================================
export function buildVendorThemeUnitTestSpec(): WxrSiteSpec {
  return {
    title: 'Theme Unit Test',
    link: 'https://wpthemetestdata.wordpress.com',
    description: 'Official WordPress Theme Unit Test Data Snapshot',
    authors: [
      {
        id: 1,
        login: 'themedemos',
        email: 'themedemos@wordpress.example',
        displayName: 'Theme Buster',
      },
      {
        id: 2,
        login: 'johndoe',
        email: 'john@wordpress.example',
        displayName: 'John Doe',
      },
    ],
    terms: [
      { id: 1, domain: 'category', slug: 'markup', name: 'Markup' },
      { id: 2, domain: 'category', slug: 'edge-case-2', name: 'Edge Case' },
      { id: 3, domain: 'post_tag', slug: 'formatting', name: 'formatting' },
      { id: 4, domain: 'post_tag', slug: 'html', name: 'html' },
    ],
    items: [
      {
        wpId: 100,
        title: 'unicorn-wallpaper',
        slug: 'unicorn-wallpaper',
        postType: 'attachment',
        status: 'inherit',
        legacyPermalink:
          'https://wpthemetestdata.wordpress.com/unicorn-wallpaper/',
        attachmentUrl:
          'https://wpthemetestdata.wordpress.com/wp-content/uploads/2026/01/unicorn.png',
      },
      {
        wpId: 1178,
        title: 'Markup: HTML Tags and Formatting',
        slug: 'markup-html-tags-and-formatting',
        postType: 'post',
        status: 'publish',
        publishedAtGmt: '2026-01-11 20:22:19',
        legacyPermalink:
          'https://wpthemetestdata.wordpress.com/2026/01/11/markup-html-tags-and-formatting/',
        taxonomies: [
          { domain: 'category', slug: 'markup', name: 'Markup' },
          { domain: 'post_tag', slug: 'formatting', name: 'formatting' },
          { domain: 'post_tag', slug: 'html', name: 'html' },
        ],
        excerpt:
          'All standard HTML tags, blockquotes, tables, and code blocks.',
        content: [
          '<!-- wp:heading {"level":2} --><h2>Headings &amp; Typography</h2><!-- /wp:heading -->',
          '<!-- wp:paragraph --><p>Verify that <strong>bold text</strong>, <em>italicized words</em>, and <code>inline code</code> survive migration cleanly.</p><!-- /wp:paragraph -->',
          '<!-- wp:quote --><blockquote><p>Single line blockquote with smart quotes — “Stay hungry, stay foolish.”</p></blockquote><!-- /wp:quote -->',
          '<!-- wp:table --><table><thead><tr><th>Division</th><th>Q1</th><th>Q2</th></tr></thead><tbody><tr><td>Cloud</td><td>42</td><td>58</td></tr><tr><td>Edge</td><td>19</td><td>31</td></tr></tbody></table><!-- /wp:table -->',
          '<!-- wp:code --><pre><code>const cms = createCms({ storage: sqliteAdapter() })</code></pre><!-- /wp:code -->',
        ].join('\n\n'),
        meta: {
          _thumbnail_id: 100,
          _edit_lock: '1700000000:1',
        },
      },
      {
        wpId: 1179,
        title:
          'Markup: Title With Special Characters ~`!@#$%^&*()-_=+{}[]/\\;:\'"?,.<>',
        slug: 'markup-title-with-special-characters',
        postType: 'post',
        status: 'publish',
        publishedAtGmt: '2026-01-12 10:00:00',
        legacyPermalink:
          'https://wpthemetestdata.wordpress.com/2026/01/12/markup-title-with-special-characters/',
        taxonomies: [
          { domain: 'category', slug: 'edge-case-2', name: 'Edge Case' },
        ],
        excerpt:
          'Putting special characters in the title should have no adverse effect on the layout or functionality.',
        content:
          '<p>Putting special characters in the title should have no adverse effect on the layout or functionality.</p><ul><li>Unordered list item one</li><li>Unordered list item two</li></ul>',
      },
      {
        wpId: 1180,
        title: 'Edge Case: Draft Post With Unserialized Meta',
        slug: 'edge-case-draft-post',
        postType: 'post',
        status: 'draft',
        publishedAtGmt: '2026-01-13 10:00:00',
        legacyPermalink: 'https://wpthemetestdata.wordpress.com/?p=1180',
        content:
          '<p>This draft post verifies non-published status preservation.</p>',
      },
      {
        wpId: 701,
        title: 'Level 1 Parent Page',
        slug: 'level-1-parent-page',
        postType: 'page',
        status: 'publish',
        publishedAtGmt: '2026-01-05 09:00:00',
        legacyPermalink:
          'https://wpthemetestdata.wordpress.com/level-1-parent-page/',
        content: '<p>Top-level parent page in the hierarchy.</p>',
      },
      {
        wpId: 702,
        title: 'Level 2 Child Page',
        slug: 'level-2-child-page',
        postType: 'page',
        status: 'publish',
        parentWpId: 701,
        publishedAtGmt: '2026-01-05 09:30:00',
        legacyPermalink:
          'https://wpthemetestdata.wordpress.com/level-1-parent-page/level-2-child-page/',
        content:
          '<p>Child page testing hierarchical parentWpId resolution and 301 redirect rules.</p>',
      },
    ],
  }
}

// ============================================================================
// Archetype 1: 01-agency-elementor-cf7 (The "Agency Brochureware" Nightmare — 45% of WP)
// ============================================================================
export function buildArchetype01AgencySpec(): WxrSiteSpec {
  return {
    title: 'Apex Digital Studio',
    link: 'https://apexstudio.example',
    description: 'Brand, Web & Product Engineering Agency',
    authors: [
      {
        id: 1,
        login: 'elena',
        email: 'elena@apexstudio.example',
        displayName: 'Elena Vance',
      },
    ],
    terms: [
      { id: 10, domain: 'industry', slug: 'fintech', name: 'Fintech' },
      { id: 11, domain: 'industry', slug: 'healthcare', name: 'Healthcare' },
      { id: 12, domain: 'category', slug: 'insights', name: 'Insights' },
    ],
    items: [
      {
        wpId: 501,
        title: 'Agency Hero Showreel Poster',
        slug: 'agency-hero-poster',
        postType: 'attachment',
        status: 'inherit',
        legacyPermalink: 'https://apexstudio.example/agency-hero-poster',
        attachmentUrl:
          'https://apexstudio.example/wp-content/uploads/2026/04/hero-poster.png',
      },
      {
        wpId: 502,
        title: 'Duplicate Agency Hero Showreel Poster',
        slug: 'agency-hero-poster-copy',
        postType: 'attachment',
        status: 'inherit',
        legacyPermalink: 'https://apexstudio.example/agency-hero-poster-copy',
        attachmentUrl:
          'https://apexstudio.example/wp-content/uploads/2026/04/hero-poster-copy.png',
      },
      // Contact Form 7 Definition (#42) with `_form` postmeta tags
      {
        wpId: 42,
        title: 'Request a Quote',
        slug: 'request-a-quote',
        postType: 'wpcf7_contact_form',
        status: 'publish',
        legacyPermalink:
          'https://apexstudio.example/?post_type=wpcf7_contact_form&p=42',
        content:
          '[text* your-name] [email* your-email] [select service "Web Design" "SEO"] [textarea your-message]',
        meta: {
          _form:
            '[text* your-name] [email* your-email] [select service "Web Design" "SEO"] [textarea your-message]',
        },
      },
      // 4 Pages: Home, About, Services, Contact
      {
        wpId: 10,
        title: 'Home — Digital Product Studio',
        slug: 'home',
        postType: 'page',
        status: 'publish',
        publishedAtGmt: '2026-04-01 10:00:00',
        legacyPermalink: 'https://apexstudio.example/home/',
        excerpt: 'We design and ship resilient web platforms.',
        content: [
          wrapElementorDivSoup(
            '<h2>Modern Digital Platforms Without Legacy Bloat</h2><p>We partner with ambitious teams to replace brittle PHP monoliths with <strong>edge-ready TypeScript applications</strong>.</p>',
            15,
          ),
          '<!-- wp:video -->',
          '<figure class="wp-block-video"><video controls src="https://apexstudio.example/wp-content/uploads/2026/04/showreel.mp4"></video><figcaption>2026 Studio Showreel</figcaption></figure>',
          '<!-- /wp:video -->',
        ].join('\n\n'),
        meta: {
          _elementor_edit_mode: 'builder',
          _elementor_version: '3.21.0',
          _elementor_data: JSON.stringify([
            {
              id: 'sec-hero',
              elType: 'section',
              elements: [
                {
                  id: 'col-hero',
                  elType: 'column',
                  elements: [
                    {
                      id: 'wid-cta',
                      elType: 'widget',
                      widgetType: 'button',
                      settings: {
                        text: 'Explore Our Engineering Process',
                        link: { url: 'https://apexstudio.example/services' },
                      },
                    },
                  ],
                },
              ],
            },
          ]),
          _thumbnail_id: 501,
          _yoast_wpseo_title: '%%title%% %%sep%% %%sitename%%',
          _yoast_wpseo_metadesc:
            'Apex Digital Studio transforms legacy WordPress sites into type-safe TanStack Start applications.',
          _yoast_wpseo_opengraph_image:
            'https://apexstudio.example/wp-content/uploads/2026/04/hero-poster.png',
        },
      },
      {
        wpId: 11,
        title: 'About Our Studio',
        slug: 'about',
        postType: 'page',
        status: 'publish',
        publishedAtGmt: '2026-04-01 11:00:00',
        legacyPermalink: 'https://apexstudio.example/about/',
        excerpt: 'Principal engineers and product designers working in sync.',
        content: wrapElementorDivSoup(
          '<h2>Built by Systems Engineers</h2><p>Founded in 2019, our team has migrated over 150 enterprise properties off legacy page builders.</p>',
          15,
        ),
        meta: {
          _elementor_edit_mode: 'builder',
          _yoast_wpseo_title: 'About Our Studio %%sep%% %%sitename%%',
          _yoast_wpseo_metadesc:
            'Meet the principal engineers behind Apex Digital Studio.',
        },
      },
      {
        wpId: 12,
        title: 'Services & Capabilities',
        slug: 'services',
        postType: 'page',
        status: 'publish',
        publishedAtGmt: '2026-04-01 12:00:00',
        legacyPermalink: 'https://apexstudio.example/services/',
        excerpt:
          'Full-stack TypeScript architecture, SEO evacuation, and design systems.',
        content: wrapElementorDivSoup(
          '<h2>What We Ship</h2><ul><li>Zero-SEO-loss WordPress Evacuations</li><li>TanStack Start &amp; Local-First SQLite Platforms</li><li>Autonomous Content &amp; SEO Agent Workflows</li></ul>',
          15,
        ),
        meta: {
          _elementor_edit_mode: 'builder',
          _yoast_wpseo_title: 'Services & Capabilities %%sep%% %%sitename%%',
          _yoast_wpseo_metadesc:
            'Enterprise WordPress evacuation, TanStack Start development, and technical SEO.',
        },
      },
      {
        wpId: 13,
        title: 'Contact Us',
        slug: 'contact',
        postType: 'page',
        status: 'publish',
        publishedAtGmt: '2026-04-02 11:00:00',
        legacyPermalink: 'https://apexstudio.example/about/contact/',
        excerpt: 'Start a conversation with our engineering leadership.',
        content: [
          wrapElementorDivSoup(
            '<h2>Tell Us About Your Roadmap</h2><p>Fill out the project brief below and our principal architects will respond within one business day.</p>',
            15,
          ),
          '[contact-form-7 id="42" title="Request a Quote"]',
        ].join('\n\n'),
        meta: {
          _elementor_edit_mode: 'builder',
          _wp_page_template: 'elementor_header_footer',
        },
      },
      // Testimonials CPT
      {
        wpId: 150,
        title: 'Vanguard Pay CTO Endorsement',
        slug: 'vanguard-pay-cto',
        postType: 'testimonial',
        status: 'publish',
        publishedAtGmt: '2026-04-12 09:00:00',
        legacyPermalink:
          'https://apexstudio.example/testimonials/vanguard-pay-cto/',
        excerpt: 'Our P99 latency dropped from 420ms to 12ms overnight.',
        content:
          '<blockquote><p>Apex Digital Studio evacuated our 600-page Elementor site in one afternoon without losing a single Google ranking.</p></blockquote>',
        meta: {
          author_name: 'Devon Brooks',
          author_role: 'CTO, Vanguard Pay',
          rating: 5,
        },
      },
      // Case Studies CPT
      {
        wpId: 201,
        title: 'Vanguard Pay: Global Checkout Replatform',
        slug: 'vanguard-pay-replatform',
        postType: 'case_study',
        status: 'publish',
        publishedAtGmt: '2026-04-15 14:00:00',
        legacyPermalink:
          'https://apexstudio.example/work/2026/04/vanguard-pay-replatform/',
        taxonomies: [{ domain: 'industry', slug: 'fintech', name: 'Fintech' }],
        excerpt: 'Sub-50ms global checkout latency across 40 currencies.',
        content: [
          wrapElementorDivSoup(
            '<h2>The Challenge</h2><p>Vanguard Pay outgrew their WooCommerce + Elementor brochure site as enterprise volume scaled past $2B annually.</p>',
            15,
          ),
          '<figure class="wp-block-image"><img src="https://apexstudio.example/wp-content/uploads/2026/04/hero-poster.png" alt="Vanguard Pay Architecture" /></figure>',
        ].join('\n\n'),
        meta: {
          _thumbnail_id: 501,
          client_name: 'Vanguard Pay',
          launch_date: '2026-04-15',
          project_url: 'https://vanguardpay.example',
          featured_study: 1,
          deliverables: '2',
          _deliverables: 'field_66a100',
          deliverables_0_phase: 'Architecture & Schema Design',
          deliverables_0_hours: 120,
          deliverables_1_phase: 'Zero-Downtime Edge Cutover',
          deliverables_1_hours: 160,
          _yoast_wpseo_title: 'Vanguard Pay Case Study %%sep%% %%sitename%%',
          _yoast_wpseo_metadesc:
            'How Apex Digital Studio cut Vanguard Pay TTFB by 84% with TanStack Start.',
        },
      },
      {
        wpId: 202,
        title: 'Helios Health: Patient Portal Modernization',
        slug: 'helios-health-portal',
        postType: 'case_study',
        status: 'publish',
        publishedAtGmt: '2026-04-20 16:00:00',
        legacyPermalink:
          'https://apexstudio.example/work/2026/04/helios-health-portal/',
        taxonomies: [
          { domain: 'industry', slug: 'healthcare', name: 'Healthcare' },
        ],
        excerpt: 'HIPAA-aligned content workflows with human review queues.',
        content: wrapElementorDivSoup(
          '<h2>Clinical Precision</h2><p>Helios Health replaced 24 fragile runtime plugins with audited TanStack CMS Integration Skills.</p>',
          15,
        ),
        meta: {
          _thumbnail_id: 502,
          client_name: 'Helios Health',
          launch_date: '2026-04-20',
          project_url: 'https://helioshealth.example',
          featured_study: 0,
          deliverables: '1',
          _deliverables: 'field_66a100',
          deliverables_0_phase: 'Content Evacuation & Audit',
          deliverables_0_hours: 95,
        },
      },
    ],
  }
}

export function buildArchetype01RestApiSnapshot() {
  return {
    root: {
      name: 'Apex Digital Studio',
      description: 'Brand, Web & Product Engineering Agency',
      url: 'https://apexstudio.example',
      namespaces: ['wp/v2', 'yoast/v1', 'contact-form-7/v1', 'elementor/v1'],
    },
    types: {
      post: { slug: 'post', name: 'Posts', rest_base: 'posts' },
      page: { slug: 'page', name: 'Pages', rest_base: 'pages' },
      testimonial: {
        slug: 'testimonial',
        name: 'Testimonials',
        rest_base: 'testimonial',
      },
      case_study: {
        slug: 'case_study',
        name: 'Case Studies',
        rest_base: 'case_study',
      },
    },
    categories: [{ id: 12, slug: 'insights', name: 'Insights' }],
    tags: [],
    media: [
      {
        id: 501,
        slug: 'agency-hero-poster',
        status: 'inherit',
        type: 'attachment',
        date_gmt: '2026-04-01T09:00:00',
        link: 'https://apexstudio.example/agency-hero-poster',
        title: { rendered: 'Agency Hero Showreel Poster' },
        source_url:
          'https://apexstudio.example/wp-content/uploads/2026/04/hero-poster.png',
      },
    ],
    pages: [
      {
        id: 10,
        slug: 'home',
        status: 'publish',
        type: 'page',
        date_gmt: '2026-04-01T10:00:00',
        link: 'https://apexstudio.example/home/',
        featured_media: 501,
        title: { rendered: 'Home — Digital Product Studio' },
        excerpt: {
          rendered: '<p>We design and ship resilient web platforms.</p>',
        },
        content: {
          rendered: wrapElementorDivSoup(
            '<h2>Modern Digital Platforms Without Legacy Bloat</h2><p>We partner with ambitious teams to replace brittle PHP monoliths with <strong>edge-ready TypeScript applications</strong>.</p>',
            15,
          ),
        },
        yoast_head_json: {
          title: 'Home — Digital Product Studio · Apex Digital Studio',
          description:
            'Apex Digital Studio transforms legacy WordPress sites into type-safe TanStack Start applications.',
        },
      },
      {
        id: 13,
        slug: 'contact',
        status: 'publish',
        type: 'page',
        date_gmt: '2026-04-02T11:00:00',
        link: 'https://apexstudio.example/about/contact/',
        title: { rendered: 'Contact Us' },
        excerpt: {
          rendered:
            '<p>Start a conversation with our engineering leadership.</p>',
        },
        content: {
          rendered: `${wrapElementorDivSoup('<h2>Tell Us About Your Roadmap</h2><p>Fill out the project brief below and our principal architects will respond within one business day.</p>', 15)}\n[contact-form-7 id="42" title="Request a Quote"]`,
        },
      },
    ],
    posts: [],
    testimonial: [
      {
        id: 150,
        slug: 'vanguard-pay-cto',
        status: 'publish',
        type: 'testimonial',
        date_gmt: '2026-04-12T09:00:00',
        link: 'https://apexstudio.example/testimonials/vanguard-pay-cto/',
        title: { rendered: 'Vanguard Pay CTO Endorsement' },
        excerpt: {
          rendered:
            '<p>Our P99 latency dropped from 420ms to 12ms overnight.</p>',
        },
        content: {
          rendered:
            '<blockquote><p>Apex Digital Studio evacuated our 600-page Elementor site in one afternoon without losing a single Google ranking.</p></blockquote>',
        },
        acf: {
          author_name: 'Devon Brooks',
          author_role: 'CTO, Vanguard Pay',
          rating: 5,
        },
      },
    ],
    case_study: [
      {
        id: 201,
        slug: 'vanguard-pay-replatform',
        status: 'publish',
        type: 'case_study',
        date_gmt: '2026-04-15T14:00:00',
        link: 'https://apexstudio.example/work/2026/04/vanguard-pay-replatform/',
        featured_media: 501,
        title: { rendered: 'Vanguard Pay: Global Checkout Replatform' },
        excerpt: {
          rendered:
            '<p>Sub-50ms global checkout latency across 40 currencies.</p>',
        },
        content: {
          rendered: wrapElementorDivSoup(
            '<h2>The Challenge</h2><p>Vanguard Pay outgrew their WooCommerce + Elementor brochure site as enterprise volume scaled past $2B annually.</p>',
            15,
          ),
        },
        acf: {
          client_name: 'Vanguard Pay',
          launch_date: '2026-04-15',
          project_url: 'https://vanguardpay.example',
          featured_study: true,
          deliverables: [
            { phase: 'Architecture & Schema Design', hours: 120 },
            { phase: 'Zero-Downtime Edge Cutover', hours: 160 },
          ],
        },
        yoast_head_json: {
          title: 'Vanguard Pay Case Study · Apex Digital Studio',
          description:
            'How Apex Digital Studio cut Vanguard Pay TTFB by 84% with TanStack Start.',
        },
      },
    ],
  }
}

// ============================================================================
// Archetype 2: 02-editorial-gutenberg-yoast (The "High-Traffic Content Hub" — 25% of WP)
// ============================================================================
export function buildArchetype02EditorialSpec(): WxrSiteSpec {
  return {
    title: 'The Stack Dispatch',
    link: 'https://stackdispatch.example',
    description:
      'Deep-dive journalism on distributed systems and modern web architecture',
    authors: [
      {
        id: 1,
        login: 'claire',
        email: 'claire@stackdispatch.example',
        displayName: 'Claire Lin',
      },
      {
        id: 2,
        login: 'marcus',
        email: 'marcus@stackdispatch.example',
        displayName: 'Marcus Vance',
      },
    ],
    // Hierarchical category (3 levels deep) + flat post_tag + custom taxonomy `series`
    terms: [
      {
        id: 1,
        domain: 'category',
        slug: 'engineering',
        name: 'Engineering',
      },
      {
        id: 2,
        domain: 'category',
        slug: 'distributed-systems',
        name: 'Distributed Systems',
        parent: 'engineering',
      },
      {
        id: 3,
        domain: 'category',
        slug: 'storage-engines',
        name: 'Storage Engines',
        parent: 'distributed-systems',
      },
      { id: 4, domain: 'post_tag', slug: 'sqlite', name: 'SQLite' },
      { id: 5, domain: 'post_tag', slug: 'edge', name: 'Edge' },
      {
        id: 6,
        domain: 'series',
        slug: 'post-wordpress-era',
        name: 'The Post-WordPress Era',
      },
    ],
    items: [
      {
        wpId: 301,
        title: 'Benchmark Flamegraph Cover',
        slug: 'benchmark-flamegraph-cover',
        postType: 'attachment',
        status: 'inherit',
        legacyPermalink:
          'https://stackdispatch.example/benchmark-flamegraph-cover',
        attachmentUrl:
          'https://stackdispatch.example/wp-content/uploads/2024/01/flamegraph.png',
      },
      {
        wpId: 88,
        title: 'Live Migration Demo Video',
        slug: 'demo-mp4',
        postType: 'attachment',
        status: 'inherit',
        legacyPermalink: 'https://stackdispatch.example/demo-mp4',
        attachmentUrl:
          'https://stackdispatch.example/wp-content/uploads/2024/01/demo.mp4',
      },
      {
        wpId: 401,
        title: 'Why Runtime PHP Plugins Are Dying in the AI Era',
        slug: 'why-php-is-dying',
        postType: 'post',
        status: 'publish',
        creator: 'claire',
        publishedAtGmt: '2023-11-14 08:30:00',
        legacyPermalink:
          'https://stackdispatch.example/2023/11/14/why-php-is-dying/',
        taxonomies: [
          { domain: 'category', slug: 'engineering', name: 'Engineering' },
          {
            domain: 'category',
            slug: 'distributed-systems',
            name: 'Distributed Systems',
          },
          {
            domain: 'category',
            slug: 'storage-engines',
            name: 'Storage Engines',
          },
          { domain: 'post_tag', slug: 'sqlite', name: 'SQLite' },
          {
            domain: 'series',
            slug: 'post-wordpress-era',
            name: 'The Post-WordPress Era',
          },
        ],
        excerpt: 'Eliminating N+1 network hops and opaque runtime hooks.',
        content: [
          '<!-- wp:paragraph -->',
          '<p>Every network hop between your application server and database adds tail latency. With <strong>libSQL</strong> and embedded SQLite replicas, reads happen in microseconds.</p>',
          '<!-- /wp:paragraph -->',
          '<!-- wp:columns -->',
          '<div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><p><strong>Legacy PHP Plugins</strong>: Mutate global state on every request.</p></div><!-- /wp:column --><!-- wp:column --><div class="wp-block-column"><p><strong>TanStack Integration Skills</strong>: Audited TypeScript schemas and durable outbox events.</p></div><!-- /wp:column --></div>',
          '<!-- /wp:columns -->',
          '<!-- wp:video {"id":88} -->',
          '<figure class="wp-block-video"><video controls src="https://stackdispatch.example/wp-content/uploads/2024/01/demo.mp4"></video><figcaption>60-second live evacuation walkthrough</figcaption></figure>',
          '<!-- /wp:video -->',
          '<!-- wp:image {"id":301} -->',
          '<figure class="wp-block-image"><img src="https://stackdispatch.example/wp-content/uploads/2024/01/flamegraph.png" alt="P99 Flamegraph Comparison" /><figcaption>Flamegraph captured under 5,000 RPS load</figcaption></figure>',
          '<!-- /wp:image -->',
          '<!-- wp:quote -->',
          '<blockquote><p>The fastest query is the one that never crosses a socket.</p></blockquote>',
          '<!-- /wp:quote -->',
        ].join('\n\n'),
        meta: {
          _thumbnail_id: 301,
          reading_time_minutes: 7,
          _yoast_wpseo_title: '%%title%% %%sep%% %%sitename%%',
          _yoast_wpseo_metadesc:
            'Full P99 latency benchmarks comparing embedded SQLite and TanStack Skills against traditional WordPress setups.',
          _yoast_wpseo_canonical:
            'https://stackdispatch.example/2023/11/14/why-php-is-dying/',
          _yoast_wpseo_opengraph_image:
            'https://stackdispatch.example/wp-content/uploads/2024/01/flamegraph.png',
        },
      },
      {
        wpId: 402,
        title: 'Zero-SEO-Loss Migrations: Preserving 10 Years of Backlinks',
        slug: 'zero-seo-loss-migrations',
        postType: 'post',
        status: 'publish',
        creator: 'marcus',
        publishedAtGmt: '2024-02-08 14:15:00',
        legacyPermalink:
          'https://stackdispatch.example/2024/02/08/zero-seo-loss-migrations/',
        taxonomies: [
          { domain: 'category', slug: 'engineering', name: 'Engineering' },
          { domain: 'post_tag', slug: 'edge', name: 'Edge' },
          {
            domain: 'series',
            slug: 'post-wordpress-era',
            name: 'The Post-WordPress Era',
          },
        ],
        excerpt:
          'How automated 301 route compilation protects organic search traffic.',
        content: [
          '<!-- wp:paragraph -->',
          '<p>The #1 reason editorial teams hesitate to leave WordPress is fear of breaking date-prefixed URLs like <code>/2023/11/14/why-php-is-dying/</code>.</p>',
          '<!-- /wp:paragraph -->',
          '<!-- wp:paragraph -->',
          '<p>See our companion piece on <a href="https://stackdispatch.example/2023/11/14/why-php-is-dying/">why runtime PHP plugins are dying</a> for the full benchmark suite.</p>',
          '<!-- /wp:paragraph -->',
        ].join('\n\n'),
        meta: {
          reading_time_minutes: 5,
          // Missing _yoast_wpseo_metadesc so autonomous SEO skill drafts a review proposal
          _yoast_wpseo_title: 'Zero-SEO-Loss Migrations %%sep%% %%sitename%%',
        },
      },
      {
        wpId: 403,
        title: 'Editorial Ethics & Fact-Checking Charter',
        slug: 'editorial-charter',
        postType: 'page',
        status: 'publish',
        creator: 'claire',
        publishedAtGmt: '2024-01-10 12:00:00',
        legacyPermalink:
          'https://stackdispatch.example/about/editorial-charter/',
        excerpt: 'How we verify benchmarks and disclose sponsorships.',
        content:
          '<!-- wp:paragraph --><p>Every benchmark published on <strong>The Stack Dispatch</strong> includes reproducible scripts and raw telemetry datasets.</p><!-- /wp:paragraph -->',
        meta: {
          rank_math_title: 'Editorial Charter | The Stack Dispatch',
          rank_math_description:
            'Our reproducible benchmark methodology and editorial independence standards.',
        },
      },
    ],
  }
}

// ============================================================================
// Archetype 3: 03-acf-directory-facetwp (The "Structured Database Disguised as WP" — 15% of WP)
// ============================================================================
export function buildArchetype03AcfDirectorySpec(): WxrSiteSpec {
  return {
    title: 'Metro Habitat Real Estate Directory',
    link: 'https://metrohabitat.example',
    description:
      'Structured property & agent catalog built with CPT UI, ACF Pro Repeaters, and FacetWP',
    authors: [
      {
        id: 1,
        login: 'broker',
        email: 'broker@metrohabitat.example',
        displayName: 'Lead Broker',
      },
    ],
    terms: [
      { id: 21, domain: 'neighborhood', slug: 'downtown', name: 'Downtown' },
      {
        id: 22,
        domain: 'neighborhood',
        slug: 'waterfront',
        name: 'Waterfront',
      },
    ],
    items: [
      // ACF Field Group Definition for `listing`
      {
        wpId: 900,
        title: 'Property Listing Fields',
        slug: 'group_listing_details',
        postType: 'acf-field-group',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field-group&p=900',
        content: phpSerialize({
          location: [
            [{ param: 'post_type', operator: '==', value: 'listing' }],
          ],
        }),
      },
      {
        wpId: 901,
        parentWpId: 900,
        title: 'Price',
        slug: 'field_listing_price',
        excerpt: 'price',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field&p=901',
        content: phpSerialize({ type: 'number', required: 1 }),
      },
      {
        wpId: 902,
        parentWpId: 900,
        title: 'Property Type',
        slug: 'field_listing_property_type',
        excerpt: 'property_type',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field&p=902',
        content: phpSerialize({
          type: 'select',
          required: 1,
          choices: {
            condo: 'Condominium',
            single_family: 'Single Family Home',
            loft: 'Industrial Loft',
          },
        }),
      },
      {
        wpId: 903,
        parentWpId: 900,
        title: 'Bedrooms',
        slug: 'field_listing_bedrooms',
        excerpt: 'bedrooms',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field&p=903',
        content: phpSerialize({ type: 'number', required: 1 }),
      },
      {
        wpId: 904,
        parentWpId: 900,
        title: 'Amenities',
        slug: 'field_64a100',
        excerpt: 'amenities',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field&p=904',
        content: phpSerialize({ type: 'repeater', required: 0 }),
      },
      {
        wpId: 905,
        parentWpId: 904,
        title: 'Amenity Name',
        slug: 'field_64a101',
        excerpt: 'name',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field&p=905',
        content: phpSerialize({ type: 'text', required: 1 }),
      },
      {
        wpId: 906,
        parentWpId: 904,
        title: 'Amenity Icon',
        slug: 'field_64a102',
        excerpt: 'icon',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field&p=906',
        content: phpSerialize({ type: 'text', required: 1 }),
      },
      {
        wpId: 907,
        parentWpId: 900,
        title: 'Listing Agents',
        slug: 'field_listing_agents',
        excerpt: 'agents',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://metrohabitat.example/?post_type=acf-field&p=907',
        content: phpSerialize({
          type: 'relationship',
          post_type: ['agent'],
          required: 1,
        }),
      },
      // Agent CPT Entities (#101 and #102)
      {
        wpId: 101,
        title: 'Sarah Jenkins',
        slug: 'sarah-jenkins',
        postType: 'agent',
        status: 'publish',
        publishedAtGmt: '2026-02-01 09:00:00',
        legacyPermalink: 'https://metrohabitat.example/agents/sarah-jenkins/',
        excerpt: 'Senior Waterfront & Luxury Penthouse Specialist.',
        content:
          '<p>Sarah has closed over $140M in residential waterfront transactions over the past decade.</p>',
        meta: {
          license_number: 'DRE-0192831',
          phone: '555-0142',
          email: 'sarah@metrohabitat.example',
        },
      },
      {
        wpId: 102,
        title: 'Marcus Chen',
        slug: 'marcus-chen',
        postType: 'agent',
        status: 'publish',
        publishedAtGmt: '2026-02-02 09:00:00',
        legacyPermalink: 'https://metrohabitat.example/agents/marcus-chen/',
        excerpt: 'Architectural Lofts & Historic Adaptive Reuse Specialist.',
        content:
          '<p>Marcus specializes in timber-frame warehouse conversions and sustainable urban infill.</p>',
        meta: {
          license_number: 'DRE-0204912',
          phone: '555-0188',
          email: 'marcus@metrohabitat.example',
        },
      },
      // Listing CPT Entities with flattened ACF repeaters + PHP-serialized relationship array `a:2:{i:0;s:3:"101";i:1;s:3:"102";}`
      {
        wpId: 950,
        title: 'The Pier 9 Glass Penthouse',
        slug: 'pier-9-glass-penthouse',
        postType: 'listing',
        status: 'publish',
        publishedAtGmt: '2026-03-10 10:00:00',
        legacyPermalink:
          'https://metrohabitat.example/listings/pier-9-glass-penthouse/',
        taxonomies: [
          { domain: 'neighborhood', slug: 'waterfront', name: 'Waterfront' },
        ],
        excerpt: 'Panoramic harbor views with private rooftop lap pool.',
        content:
          '<p>Occupying the entire top floor of Pier 9, this residence features 14-foot floor-to-ceiling low-iron glass and direct elevator access.</p>',
        meta: {
          price: 2450000,
          _price: 'field_listing_price',
          property_type: 'condo',
          _property_type: 'field_listing_property_type',
          bedrooms: 3,
          _bedrooms: 'field_listing_bedrooms',
          amenities: '2',
          _amenities: 'field_64a100',
          amenities_0_name: 'Pool',
          amenities_0_icon: 'water',
          amenities_1_name: 'EV Charger',
          amenities_1_icon: 'bolt',
          // PHP-serialized relationship array: a:2:{i:0;s:3:"101";i:1;s:3:"102";}
          agents: ['101', '102'],
          _agents: 'field_listing_agents',
        },
      },
      {
        wpId: 951,
        title: 'Foundry District Timber Loft',
        slug: 'foundry-district-timber-loft',
        postType: 'listing',
        status: 'publish',
        publishedAtGmt: '2026-03-14 15:00:00',
        legacyPermalink:
          'https://metrohabitat.example/listings/foundry-district-timber-loft/',
        taxonomies: [
          { domain: 'neighborhood', slug: 'downtown', name: 'Downtown' },
        ],
        excerpt:
          'Authentic 1912 heavy-timber warehouse loft with private terrace.',
        content:
          '<p>Exposed Douglas fir beams, hydronic radiant concrete floors, and chef-grade induction kitchen.</p>',
        meta: {
          price: 1180000,
          _price: 'field_listing_price',
          property_type: 'loft',
          _property_type: 'field_listing_property_type',
          bedrooms: 2,
          _bedrooms: 'field_listing_bedrooms',
          amenities: '1',
          _amenities: 'field_64a100',
          amenities_0_name: 'Rooftop Deck',
          amenities_0_icon: 'sun',
          agents: ['102'],
          _agents: 'field_listing_agents',
        },
      },
    ],
  }
}

// ============================================================================
// Archetype 4: 04-roastery-legacy-wp (The `app/base` Coffee Shop Twin — 10% of WP)
// ============================================================================
export function buildArchetype04RoasteryLegacyWpSpec(): WxrSiteSpec {
  const brewingPosts: Array<WxrItemSpec> = [
    {
      wpId: 860,
      title: 'Mastering the V60 Pour-Over Ratio',
      slug: 'v60-pour-over-ratio',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-01 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/01/v60-pour-over-ratio/',
      excerpt: 'Why a 1:16 coffee-to-water ratio unlocks floral clarity.',
      content:
        '<!-- wp:paragraph --><p>Start with 20g of freshly ground <strong>House beans</strong> and 320g of filtered water at 94°C.</p><!-- /wp:paragraph --><!-- wp:image --><figure class="wp-block-image"><img src="https://morningcup.example/wp-content/uploads/2026/09/v60-bloom.png" alt="V60 Coffee Bloom" /></figure><!-- /wp:image -->',
    },
    {
      wpId: 861,
      title: 'Dialing In Espresso Extraction Yield',
      slug: 'dialing-in-espresso-extraction',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-03 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/03/dialing-in-espresso-extraction/',
      excerpt: 'Balancing sweetness and acidity at 9 bars of pressure.',
      content:
        '<!-- wp:paragraph --><p>Aim for an 18g dose yielding 36g of liquid espresso in 27–30 seconds.</p><!-- /wp:paragraph --><!-- wp:video --><figure class="wp-block-video"><video controls src="https://morningcup.example/wp-content/uploads/2026/09/bottomless-shot.mp4"></video><figcaption>Bottomless portafilter extraction</figcaption></figure><!-- /wp:video -->',
    },
    {
      wpId: 862,
      title: 'Chemex Brewing Guide for Clean Sweet Cups',
      slug: 'chemex-brewing-guide',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-05 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/05/chemex-brewing-guide/',
      excerpt:
        'Bonded paper filters remove sediment and highlight stone-fruit notes.',
      content:
        '<!-- wp:paragraph --><p>Coarse-medium grind size prevents stalling during the final drawdown phase.</p><!-- /wp:paragraph -->',
    },
    {
      wpId: 863,
      title: 'AeroPress Inverted Method for Travel',
      slug: 'aeropress-inverted-method',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-07 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/07/aeropress-inverted-method/',
      excerpt: 'Immersion steeping meets pneumatic pressure.',
      content:
        '<!-- wp:paragraph --><p>Steep for 90 seconds before flipping and pressing gently over 30 seconds.</p><!-- /wp:paragraph -->',
    },
    {
      wpId: 864,
      title: 'Cold Brew Concentrate at Scale',
      slug: 'cold-brew-concentrate-guide',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-09 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/09/cold-brew-concentrate-guide/',
      excerpt:
        '16-hour ambient extraction for chocolatey, low-acid refreshment.',
      content:
        '<!-- wp:paragraph --><p>Dilute 1:1 with filtered water or oat milk over large cube ice.</p><!-- /wp:paragraph -->',
    },
    {
      wpId: 865,
      title: 'French Press Without the Silt: The Hoffmann Technique',
      slug: 'french-press-clean-cup',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-11 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/11/french-press-clean-cup/',
      excerpt: 'Skimming the crust and waiting 5 minutes before plunging.',
      content:
        '<!-- wp:paragraph --><p>Resting the brew lets fine particles settle to the bottom of the carafe.</p><!-- /wp:paragraph -->',
    },
    {
      wpId: 866,
      title: 'Steaming Barista Oat Milk to Microfoam Perfection',
      slug: 'steaming-oat-milk-microfoam',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-13 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/13/steaming-oat-milk-microfoam/',
      excerpt: 'Why temperature control at 60°C prevents splitting.',
      content:
        '<!-- wp:paragraph --><p>Introduce air during the first 3 seconds, then submerge the wand to vortex.</p><!-- /wp:paragraph -->',
    },
    {
      wpId: 867,
      title: 'Water Chemistry for Specialty Coffee: GH and KH Explained',
      slug: 'water-chemistry-for-coffee',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-15 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/15/water-chemistry-for-coffee/',
      excerpt:
        'Magnesium ions bind to volatile aromatics while bicarbonate buffers acidity.',
      content:
        '<!-- wp:paragraph --><p>Target 60 ppm general hardness and 40 ppm alkalinity for balanced extraction.</p><!-- /wp:paragraph -->',
    },
    {
      wpId: 868,
      title: 'Kalita Wave Flat-Bottom Dripper Guide',
      slug: 'kalita-wave-dripper-guide',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-17 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/17/kalita-wave-dripper-guide/',
      excerpt: 'Three-hole flat bed geometry promotes even extraction.',
      content:
        '<!-- wp:paragraph --><p>Pulse pour in 50g increments to keep the wave filter walls hydrated without bypassing.</p><!-- /wp:paragraph -->',
    },
    {
      wpId: 869,
      title: 'Roast Resting & Degassing: When Do Beans Peak?',
      slug: 'roast-resting-and-degassing',
      postType: 'post',
      status: 'publish',
      publishedAtGmt: '2026-09-19 10:00:00',
      legacyPermalink:
        'https://morningcup.example/2026/09/19/roast-resting-and-degassing/',
      excerpt: 'Why light roasts shine at day 10–14 post-roast.',
      content:
        '<!-- wp:paragraph --><p>CO2 trapped during roasting escapes through one-way valve bags over the first week.</p><!-- /wp:paragraph -->',
    },
  ]

  return {
    title: 'Morning Cup',
    link: 'https://morningcup.example',
    description:
      'Artisanal Coffee Shop, Roastery & Bakery — WordPress Legacy Twin of app/base',
    authors: [
      {
        id: 1,
        login: 'barista',
        email: 'admin@morningcup.example',
        displayName: 'Morning Cup Admin',
      },
    ],
    items: [
      // Media attachment for brewing guides
      {
        wpId: 809,
        title: 'V60 Bloom Photo',
        slug: 'v60-bloom-png',
        postType: 'attachment',
        status: 'inherit',
        legacyPermalink: 'https://morningcup.example/v60-bloom-png',
        attachmentUrl:
          'https://morningcup.example/wp-content/uploads/2026/09/v60-bloom.png',
      },
      // ACF Field Group for `coffee_bean`
      {
        wpId: 790,
        title: 'Coffee Bean Origin & Roast Specs',
        slug: 'group_mc_coffee_bean',
        postType: 'acf-field-group',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field-group&p=790',
        content: phpSerialize({
          location: [
            [{ param: 'post_type', operator: '==', value: 'coffee_bean' }],
          ],
        }),
      },
      {
        wpId: 791,
        parentWpId: 790,
        title: 'Origin',
        slug: 'field_mc_bean_origin',
        excerpt: 'origin',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field&p=791',
        content: phpSerialize({ type: 'text', required: 1 }),
      },
      {
        wpId: 792,
        parentWpId: 790,
        title: 'Roast Level',
        slug: 'field_mc_bean_roast_level',
        excerpt: 'roast_level',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field&p=792',
        content: phpSerialize({
          type: 'select',
          required: 1,
          choices: { light: 'Light', medium: 'Medium', dark: 'Dark' },
        }),
      },
      {
        wpId: 793,
        parentWpId: 790,
        title: 'Tasting Notes',
        slug: 'field_mc_bean_tasting_notes',
        excerpt: 'tasting_notes',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field&p=793',
        content: phpSerialize({ type: 'text', required: 1 }),
      },
      {
        wpId: 794,
        parentWpId: 790,
        title: 'Price (cents)',
        slug: 'field_mc_bean_price_cents',
        excerpt: 'price_cents',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field&p=794',
        content: phpSerialize({ type: 'number', required: 1 }),
      },
      // ACF Field Group for `menu_item` (legacy WP twin of `app/base` products)
      {
        wpId: 800,
        title: 'Menu Item Fields',
        slug: 'group_morning_cup_menu_items',
        postType: 'acf-field-group',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field-group&p=800',
        content: phpSerialize({
          location: [
            [{ param: 'post_type', operator: '==', value: 'menu_item' }],
          ],
        }),
      },
      {
        wpId: 801,
        parentWpId: 800,
        title: 'Category',
        slug: 'field_mc_product_category',
        excerpt: 'category',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field&p=801',
        content: phpSerialize({
          type: 'select',
          required: 1,
          choices: { beans: 'beans', drink: 'drink', pastry: 'pastry' },
        }),
      },
      {
        wpId: 802,
        parentWpId: 800,
        title: 'Supplier',
        slug: 'field_mc_product_supplier',
        excerpt: 'supplier',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field&p=802',
        content: phpSerialize({
          type: 'text',
          required: 1,
        }),
      },
      {
        wpId: 803,
        parentWpId: 800,
        title: 'Price (cents)',
        slug: 'field_mc_product_price_cents',
        excerpt: 'priceCents',
        postType: 'acf-field',
        status: 'publish',
        legacyPermalink:
          'https://morningcup.example/?post_type=acf-field&p=803',
        content: phpSerialize({ type: 'number', required: 1 }),
      },
      // Custom Post Type `coffee_bean`
      {
        wpId: 805,
        title: 'Yirgacheffe Halo Beriti',
        slug: 'yirgacheffe-halo-beriti',
        postType: 'coffee_bean',
        status: 'publish',
        publishedAtGmt: '2026-09-01 07:30:00',
        legacyPermalink:
          'https://morningcup.example/beans/yirgacheffe-halo-beriti/',
        excerpt: 'Washed heirloom lot from Gedeb, Ethiopia.',
        content:
          '<p>Grown at 2,150m elevation with vibrant jasmine, bergamot, and white peach notes.</p>',
        meta: {
          origin: 'Ethiopia',
          _origin: 'field_mc_bean_origin',
          roast_level: 'light',
          _roast_level: 'field_mc_bean_roast_level',
          tasting_notes: 'Jasmine, Bergamot, White Peach',
          _tasting_notes: 'field_mc_bean_tasting_notes',
          price_cents: 2100,
          _price_cents: 'field_mc_bean_price_cents',
        },
      },
      {
        wpId: 806,
        title: 'Huila Finca El Mirador',
        slug: 'huila-finca-el-mirador',
        postType: 'coffee_bean',
        status: 'publish',
        publishedAtGmt: '2026-09-01 07:45:00',
        legacyPermalink:
          'https://morningcup.example/beans/huila-finca-el-mirador/',
        excerpt: 'Sweet pink bourbon lot from Pitalito, Colombia.',
        content:
          '<p>Balanced caramel body with bright blood orange acidity and cocoa finish.</p>',
        meta: {
          origin: 'Colombia',
          _origin: 'field_mc_bean_origin',
          roast_level: 'medium',
          _roast_level: 'field_mc_bean_roast_level',
          tasting_notes: 'Caramel, Blood Orange, Cocoa',
          _tasting_notes: 'field_mc_bean_tasting_notes',
          price_cents: 1950,
          _price_cents: 'field_mc_bean_price_cents',
        },
      },
      // Custom Post Type `store_location`
      {
        wpId: 807,
        title: 'Morning Cup Roastery & Flagship Bar',
        slug: 'roastery-flagship',
        postType: 'store_location',
        status: 'publish',
        publishedAtGmt: '2026-09-01 07:50:00',
        legacyPermalink:
          'https://morningcup.example/locations/roastery-flagship/',
        excerpt: 'Our main production roastery and tasting bar.',
        content:
          '<p>Watch daily roast batches on our Loring S15 Falcon while enjoying single-origin flights.</p>',
        meta: {
          hours: 'Mon–Sun 6:30am – 6:00pm',
          address: '412 NW Couch St, Portland, OR',
          lat: 45.5236,
          lng: -122.675,
        },
      },
      {
        wpId: 808,
        title: 'Morning Cup Corner Kiosk',
        slug: 'corner-kiosk',
        postType: 'store_location',
        status: 'publish',
        publishedAtGmt: '2026-09-01 07:55:00',
        legacyPermalink: 'https://morningcup.example/locations/corner-kiosk/',
        excerpt: 'Express walk-up espresso window and warm pastries.',
        content:
          '<p>Fast morning espresso and fresh Corner Bakery croissants steps from the transit mall.</p>',
        meta: {
          hours: 'Mon–Fri 6:00am – 3:00pm',
          address: '88 SW Morrison St, Portland, OR',
          lat: 45.5189,
          lng: -122.6782,
        },
      },
      // Custom Post Type `menu_item` (`beans`, `oat-latte`, `espresso`, `croissant`, `muffin`)
      {
        wpId: 820,
        title: 'House beans',
        slug: 'beans',
        postType: 'menu_item',
        status: 'publish',
        publishedAtGmt: '2026-09-02 09:00:00',
        legacyPermalink: 'https://morningcup.example/shop/beans/',
        content:
          '<p>Washed Colombian &amp; Ethiopian blend roasted for espresso and filter.</p>',
        meta: {
          name: 'House beans',
          category: 'beans',
          _category: 'field_mc_product_category',
          supplier: 'roastery',
          _supplier: 'field_mc_product_supplier',
          priceCents: 1800,
          _priceCents: 'field_mc_product_price_cents',
        },
      },
      {
        wpId: 821,
        title: 'Oat-milk latte',
        slug: 'oat-latte',
        postType: 'menu_item',
        status: 'publish',
        publishedAtGmt: '2026-09-02 09:05:00',
        legacyPermalink: 'https://morningcup.example/shop/oat-latte/',
        content:
          '<p>Double shot of House beans over silky steamed barista oat milk.</p>',
        meta: {
          name: 'Oat-milk latte',
          category: 'drink',
          _category: 'field_mc_product_category',
          supplier: 'roastery',
          _supplier: 'field_mc_product_supplier',
          priceCents: 500,
          _priceCents: 'field_mc_product_price_cents',
        },
      },
      {
        wpId: 822,
        title: 'Espresso',
        slug: 'espresso',
        postType: 'menu_item',
        status: 'publish',
        publishedAtGmt: '2026-09-02 09:10:00',
        legacyPermalink: 'https://morningcup.example/shop/espresso/',
        content:
          '<p>18g in, 36g out in 28 seconds with notes of dark chocolate and citrus.</p>',
        meta: {
          name: 'Espresso',
          category: 'drink',
          _category: 'field_mc_product_category',
          supplier: 'roastery',
          _supplier: 'field_mc_product_supplier',
          priceCents: 300,
          _priceCents: 'field_mc_product_price_cents',
        },
      },
      {
        wpId: 823,
        title: 'Croissant',
        slug: 'croissant',
        postType: 'menu_item',
        status: 'publish',
        publishedAtGmt: '2026-09-02 09:15:00',
        legacyPermalink: 'https://morningcup.example/shop/croissant/',
        content:
          '<p>27-layer cultured butter croissant from Corner Bakery.</p>',
        meta: {
          name: 'Croissant',
          category: 'pastry',
          _category: 'field_mc_product_category',
          supplier: 'bakery',
          _supplier: 'field_mc_product_supplier',
          priceCents: 350,
          _priceCents: 'field_mc_product_price_cents',
        },
      },
      {
        wpId: 824,
        title: 'Blueberry muffin',
        slug: 'muffin',
        postType: 'menu_item',
        status: 'publish',
        publishedAtGmt: '2026-09-02 09:20:00',
        legacyPermalink: 'https://morningcup.example/shop/muffin/',
        content:
          '<p>Wild Maine blueberry muffin topped with demerara sugar crunch.</p>',
        meta: {
          name: 'Blueberry muffin',
          category: 'pastry',
          _category: 'field_mc_product_category',
          supplier: 'bakery',
          _supplier: 'field_mc_product_supplier',
          priceCents: 325,
          _priceCents: 'field_mc_product_price_cents',
        },
      },
      // Pages: `welcome` + `catering` (with `[wpforms id="19"]`)
      {
        wpId: 840,
        title: 'Welcome to Morning Cup',
        slug: 'welcome',
        postType: 'page',
        status: 'publish',
        publishedAtGmt: '2026-09-01 08:00:00',
        legacyPermalink: 'https://morningcup.example/welcome/',
        excerpt: 'Track inventory, suppliers, and sales.',
        content:
          '<!-- wp:paragraph --><p>Track inventory, suppliers, and sales. Ask the agent for a trends report, or edit your records in Content.</p><!-- /wp:paragraph -->',
        meta: {
          _yoast_wpseo_title: 'Welcome to Morning Cup',
          _yoast_wpseo_metadesc:
            'Track inventory, suppliers, and sales in Morning Cup.',
        },
      },
      {
        wpId: 841,
        title: 'Coffee Bar Catering & Wholesale Inquiries',
        slug: 'catering',
        postType: 'page',
        status: 'publish',
        publishedAtGmt: '2026-09-02 11:00:00',
        legacyPermalink: 'https://morningcup.example/catering/',
        excerpt:
          'Book our mobile La Marzocco espresso cart for your next event.',
        content: [
          wrapElementorDivSoup(
            '<h2>Mobile Espresso Bar &amp; Pastry Catering</h2><p>We bring specialty coffee, house-made syrups, and Corner Bakery pastries to conferences and weddings across Portland.</p>',
            15,
          ),
          '[wpforms id="19" title="Catering Inquiry"]',
        ].join('\n\n'),
        meta: {
          _elementor_edit_mode: 'builder',
        },
      },
      // 10 Brewing Method Blog Posts
      ...brewingPosts,
    ],
  }
}

// ============================================================================
// Deterministic Fixture Materializer
// ============================================================================
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d,
  0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
])

const TINY_MP4 = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
])

export async function runDeterministicEvacuation(
  wxrXml: string,
): Promise<EvacuateWpResult> {
  return evacuateWordPress({
    wxr: wxrXml,
    target: 'base',
    installSkills: true,
    loadMediaBytes: async (url) => (url.endsWith('.mp4') ? TINY_MP4 : TINY_PNG),
  })
}

export async function generateAllFixtures(
  fixturesRoot = path.dirname(fileURLToPath(import.meta.url)),
): Promise<void> {
  // 1. vendor/wp-theme-unit-test.xml
  const vendorDir = path.join(fixturesRoot, 'vendor')
  mkdirSync(vendorDir, { recursive: true })
  const vendorXml = buildWxrXml(buildVendorThemeUnitTestSpec())
  writeFileSync(
    path.join(vendorDir, 'wp-theme-unit-test.xml'),
    vendorXml,
    'utf8',
  )

  // 2. Archetypes 01 - 04
  const archetypes: Array<{
    dir: string
    spec: WxrSiteSpec
    restApiSnapshot?: Record<string, unknown>
  }> = [
    {
      dir: '01-agency-elementor-cf7',
      spec: buildArchetype01AgencySpec(),
      restApiSnapshot: buildArchetype01RestApiSnapshot(),
    },
    {
      dir: '02-editorial-gutenberg-yoast',
      spec: buildArchetype02EditorialSpec(),
    },
    {
      dir: '03-acf-directory-facetwp',
      spec: buildArchetype03AcfDirectorySpec(),
    },
    {
      dir: '04-roastery-legacy-wp',
      spec: buildArchetype04RoasteryLegacyWpSpec(),
    },
  ]

  for (const arch of archetypes) {
    const targetDir = path.join(fixturesRoot, arch.dir)
    mkdirSync(targetDir, { recursive: true })

    const wxrXml = buildWxrXml(arch.spec)
    writeFileSync(path.join(targetDir, 'export.wxr.xml'), wxrXml, 'utf8')

    if (arch.restApiSnapshot) {
      writeFileSync(
        path.join(targetDir, 'rest-api-snapshot.json'),
        JSON.stringify(arch.restApiSnapshot, null, 2) + '\n',
        'utf8',
      )
    }

    const evacResult = await runDeterministicEvacuation(wxrXml)
    const expectedSnapshot = buildExpectedSnapshot(evacResult)
    writeFileSync(
      path.join(targetDir, 'expected-cms-snapshot.json'),
      JSON.stringify(expectedSnapshot, null, 2) + '\n',
      'utf8',
    )
  }
}

// Allow running directly via `npx tsx packages/cms-migrate-wp/fixtures/generate-fixtures.ts`
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  await generateAllFixtures()
}
