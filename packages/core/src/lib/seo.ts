/**
 * SEO & OpenGraph `<head>` helper for TanStack Router routes (`head()`).
 *
 * Derives `<title>`, `<meta name="description">`, OpenGraph (`og:*`), Twitter
 * Card (`twitter:*`), robots draft protection, and canonical `<link>` tags
 * directly from a CMS document and the registered collection/theme.
 *
 * Client-safe.
 */
import { collections, getImageField } from '../schema'
import { getTheme } from './theme'
import type { Collection, Doc } from '../schema'

export interface CmsHeadOptions {
  /** Collection name or definition used to resolve `titleField` and `imageField`. */
  collection?: string | Collection
  /** Override the site name appended to `<title>` (defaults to `getTheme().name`). */
  siteName?: string
  /** Explicit page title override. */
  title?: string
  /** Explicit meta description override. */
  description?: string
  /** Explicit social/OpenGraph image URL override. */
  image?: string
  /** Canonical URL for `<link rel="canonical">` and `og:url`. */
  canonicalUrl?: string
  /** OpenGraph type (`'website'` or `'article'`). */
  type?: 'website' | 'article'
  /** When true (default), unpublished drafts emit `noindex, nofollow`. */
  noIndexDrafts?: boolean
}

export interface CmsHeadResult {
  meta: Array<Record<string, string>>
  links: Array<Record<string, string>>
}

function str(val: unknown): string {
  return typeof val === 'string' ? val.trim() : ''
}

function resolveCollection(col?: string | Collection): Collection | undefined {
  if (!col) return undefined
  if (typeof col === 'string') {
    try {
      return collections()[col]
    } catch {
      return undefined
    }
  }
  return col
}

function resolveDescription(doc: Record<string, unknown>): string {
  for (const key of ['excerpt', 'description', 'summary', 'subheading']) {
    const val = str(doc[key])
    if (val) return val
  }
  if (Array.isArray(doc.blocks)) {
    for (const b of doc.blocks) {
      if (b && typeof b === 'object' && !Array.isArray(b)) {
        const sub = str((b as Record<string, unknown>).subheading)
        if (sub) return sub
      }
    }
  }
  return ''
}

function resolveImage(
  doc: Record<string, unknown>,
  collection?: Collection,
): string {
  if (collection) {
    const imgField = getImageField(collection)
    if (imgField) {
      const val = str(doc[imgField])
      if (val) return val
    }
  }
  for (const key of ['hero', 'image', 'coverImage', 'featuredImage', 'cover']) {
    const val = str(doc[key])
    if (val) return val
  }
  if (Array.isArray(doc.blocks)) {
    for (const b of doc.blocks) {
      if (b && typeof b === 'object' && !Array.isArray(b)) {
        const img = str((b as Record<string, unknown>).image)
        if (img) return img
      }
    }
  }
  return ''
}

/**
 * Build `meta` and `links` arrays for a TanStack Router route `head()` method
 * from a CMS document.
 */
export function cmsHead<TDoc extends object = Doc>(
  doc: TDoc | null | undefined,
  options?: CmsHeadOptions,
): CmsHeadResult {
  const rec = (doc ?? null) as Record<string, unknown> | null
  let siteName = options?.siteName ?? ''
  if (!siteName) {
    try {
      siteName = getTheme().name
    } catch {
      siteName = 'TanStack CMS'
    }
  }

  const collection = resolveCollection(options?.collection)
  const titleField = collection?.titleField ?? 'title'
  const rawDocTitle = rec ? str(rec[titleField]) || str(rec.title) : ''
  const pageTitle = options?.title ?? rawDocTitle
  const fullTitle =
    pageTitle && siteName && pageTitle !== siteName
      ? `${pageTitle} · ${siteName}`
      : pageTitle || siteName

  const description =
    options?.description ?? (rec ? resolveDescription(rec) : '')
  const image = options?.image ?? (rec ? resolveImage(rec, collection) : '')
  const ogType =
    options?.type ?? (collection?.name === 'post' ? 'article' : 'website')

  const meta: Array<Record<string, string>> = [{ title: fullTitle }]

  if (description) {
    meta.push({ name: 'description', content: description })
  }

  meta.push({ property: 'og:title', content: pageTitle || fullTitle })
  meta.push({ property: 'og:type', content: ogType })
  if (siteName) {
    meta.push({ property: 'og:site_name', content: siteName })
  }
  if (description) {
    meta.push({ property: 'og:description', content: description })
  }
  if (image) {
    meta.push({ property: 'og:image', content: image })
    meta.push({ name: 'twitter:card', content: 'summary_large_image' })
    meta.push({ name: 'twitter:image', content: image })
  } else {
    meta.push({ name: 'twitter:card', content: 'summary' })
  }
  meta.push({ name: 'twitter:title', content: pageTitle || fullTitle })
  if (description) {
    meta.push({ name: 'twitter:description', content: description })
  }
  if (options?.canonicalUrl) {
    meta.push({ property: 'og:url', content: options.canonicalUrl })
  }

  const noIndexDrafts = options?.noIndexDrafts ?? true
  if (noIndexDrafts && rec && !rec.published) {
    meta.push({ name: 'robots', content: 'noindex, nofollow' })
  }

  const links: Array<Record<string, string>> = []
  if (options?.canonicalUrl) {
    links.push({ rel: 'canonical', href: options.canonicalUrl })
  }

  return { meta, links }
}
