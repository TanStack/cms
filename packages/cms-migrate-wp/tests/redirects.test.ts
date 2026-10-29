import { describe, expect, it } from 'vitest'
import {
  compileRedirects,
  computeNewRoutePath,
  extractLegacyPath,
  extractSeoMetadata,
} from '../src/index'
import type { WpIrEntity } from '../src/types'

function entity(overrides: Partial<WpIrEntity> = {}): WpIrEntity {
  return {
    wpId: 1,
    postType: 'post',
    slug: 'hello',
    status: 'publish',
    publishedAt: null,
    authorEmail: 'a@example.com',
    title: 'Hello World',
    rawContent: '',
    excerpt: '',
    taxonomies: [],
    meta: {},
    legacyPermalink: '',
    ...overrides,
  }
}

describe('extractLegacyPath', () => {
  it.each([
    ['', '/'],
    ['/already/rooted/', '/already/rooted/'],
    ['https://old.example.com/2020/01/hi/?p=3', '/2020/01/hi/?p=3'],
    ['relative/path', '/relative/path'],
  ])('%j -> %j', (input, expected) => {
    expect(extractLegacyPath(input)).toBe(expected)
  })
})

describe('computeNewRoutePath', () => {
  it('routes pages, posts, and custom types, falling back to the WP id', () => {
    expect(
      computeNewRoutePath(entity({ postType: 'page', slug: '/about/' })),
    ).toBe('/p/about')
    expect(computeNewRoutePath(entity({ slug: '' }))).toBe('/post/item-1')
    expect(
      computeNewRoutePath(entity({ postType: 'product', slug: 'mug' })),
    ).toBe('/c/product/mug')
  })
})

describe('extractSeoMetadata', () => {
  it('falls back to RankMath fields and the featured image', () => {
    const seo = extractSeoMetadata(
      entity({
        postType: 'product',
        meta: {
          rank_math_title: '%%title%% %%sep%% %%sitename%%%%page%%',
          rank_math_description: 'About %%title%%',
          rank_math_canonical_url: ' https://example.com/mug ',
          rank_math_robots: ['index', 'noindex'],
          _thumbnail_id: '7',
        },
      }),
      {
        siteTitle: 'Shop',
        attachmentIdToUrl: new Map([[7, 'https://cdn.example.com/mug.png']]),
      },
    )
    expect(seo).toEqual({
      metaTitle: 'Hello World · Shop',
      metaDescription: 'About Hello World',
      canonicalUrl: 'https://example.com/mug',
      ogImage: 'https://cdn.example.com/mug.png',
      noIndex: true,
      jsonLdType: 'Product',
    })
  })

  it('uses defaults when no SEO plugin metadata exists', () => {
    expect(
      extractSeoMetadata(
        entity({
          postType: 'page',
          meta: { _thumbnail_id: 'nope', rank_math_robots: 'noindex,nofollow' },
        }),
      ),
    ).toEqual({
      metaTitle: 'Hello World',
      metaDescription: '',
      noIndex: true,
      jsonLdType: 'WebPage',
    })
    expect(
      extractSeoMetadata(
        entity({ meta: { '_yoast_wpseo_meta-robots-noindex': 1 } }),
      ),
    ).toMatchObject({ noIndex: true, jsonLdType: 'Article' })
  })
})

describe('compileRedirects', () => {
  it('skips non-content types, unpublished entries, and duplicate sources', () => {
    const redirects = compileRedirects([
      entity({ postType: 'attachment', legacyPermalink: '/a/' }),
      entity({ postType: 'nav_menu_item', legacyPermalink: '/b/' }),
      entity({ status: 'draft', legacyPermalink: '/c/' }),
      entity({ legacyPermalink: '/post/hello' }),
      entity({
        wpId: 2,
        slug: 'renamed',
        legacyPermalink: '/?p=2',
        meta: { _wp_old_slug: '/old-name' },
      }),
      entity({ wpId: 3, slug: 'dupe', legacyPermalink: '/?p=2' }),
      entity({
        wpId: 4,
        slug: 'not-a-path',
        legacyPermalink: 'https://x.test/',
      }),
    ])
    expect(redirects.map((r) => [r.from, r.to])).toEqual([
      ['/?p=2', '/post/renamed'],
      ['/old-name', '/post/renamed'],
    ])
  })
})
