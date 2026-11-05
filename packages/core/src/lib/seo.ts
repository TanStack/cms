/**
 * SEO & OpenGraph `<head>` helper for TanStack Router routes (`head()`).
 *
 * Derives `<title>`, `<meta name="description">`, OpenGraph (`og:*`), Twitter
 * Card (`twitter:*`), robots draft protection, and canonical `<link>` tags
 * directly from a CMS document and the registered collection/theme.
 *
 * Client-safe.
 */
import {
  collections,
  getBylineField,
  getImageField,
  getSummaryField,
  isArticleSchemaType,
} from '../schema'
import { getTheme } from './theme'
import type { Collection, Doc, Field } from '../schema'

/**
 * A `seo` group field for collections: per-document title, description,
 * social image, canonical URL, and `noindex` overrides. `cmsHead` and the
 * sitemap read it when present.
 */
export function seoField(): Field {
  return {
    name: 'seo',
    label: 'SEO',
    type: 'group',
    fields: [
      {
        name: 'title',
        label: 'Meta title',
        type: 'text',
        required: false,
        max: 70,
      },
      {
        name: 'description',
        label: 'Meta description',
        type: 'textarea',
        required: false,
        max: 160,
      },
      { name: 'image', label: 'Social image', type: 'image', required: false },
      {
        name: 'canonical',
        label: 'Canonical URL',
        type: 'url',
        required: false,
      },
      {
        name: 'noindex',
        label: 'Hide from search engines',
        type: 'boolean',
        required: false,
      },
    ],
  }
}

/**
 * A redirect target the site will send: a same-site path (`/docs`, not the
 * protocol-relative `//host`) or an absolute `http:` / `https:` URL.
 */
export function isSafeRedirectTarget(to: unknown): to is string {
  if (typeof to !== 'string') return false
  const t = to.trim()
  if (t.startsWith('/')) return !/^\/[/\\]/.test(t)
  try {
    const { protocol } = new URL(t)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * A collection of redirects (`from` path → `to` path or URL). Add it to
 * `defineCms({ collections })`; the public catch-all route and
 * `handleRedirect` consult it for unmatched paths.
 */
export function redirectsCollection(name = 'redirect'): Collection {
  return {
    name,
    label: 'Redirects',
    titleField: 'from',
    fields: [
      {
        name: 'from',
        label: 'From path',
        type: 'text',
        required: true,
        unique: true,
        index: true,
        validate: (v) =>
          typeof v === 'string' && v.startsWith('/')
            ? undefined
            : 'Must be a path starting with /',
      },
      {
        name: 'to',
        label: 'To (path or URL)',
        type: 'text',
        required: true,
        validate: (v) =>
          isSafeRedirectTarget(v)
            ? undefined
            : 'Must be a path starting with / or an http(s) URL',
      },
      {
        name: 'permanent',
        label: 'Permanent (301)',
        type: 'boolean',
        defaultValue: true,
      },
    ],
  }
}

/** Values of a document's `seo` group, if it has one. */
export interface SeoOverrides {
  title?: string
  description?: string
  image?: string
  canonical?: string
  noindex?: boolean
}

export function seoOverrides(doc: object | null | undefined): SeoOverrides {
  const seo = (doc as Record<string, unknown> | null | undefined)?.seo
  if (!seo || typeof seo !== 'object' || Array.isArray(seo)) return {}
  const s = seo as Record<string, unknown>
  const text = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim() : undefined
  return {
    title: text(s.title),
    description: text(s.description),
    image: text(s.image),
    canonical: text(s.canonical),
    noindex: s.noindex === true,
  }
}

export interface CmsHeadOptions {
  /**
   * Collection name or definition. Its roles (`titleField`, `summaryField`,
   * `imageField`, `bylineField`, `dateField`) decide what the tags read.
   */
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
  /**
   * Force `noindex, nofollow` regardless of publish state. Use for pages that
   * must never be indexed even when the document is published (e.g. shareable
   * draft previews).
   */
  noindex?: boolean
  /**
   * Emit a JSON-LD `<script>`: `true` derives one with `cmsJsonLd`, an
   * object is used as-is.
   */
  jsonLd?: boolean | Record<string, unknown>
}

export interface CmsHeadResult {
  meta: Array<Record<string, string>>
  links: Array<Record<string, string>>
  scripts: Array<{ type: string; children: string }>
}

export interface CmsJsonLdOptions {
  collection?: string | Collection
  /** Absolute URL of the page. */
  url?: string
  siteName?: string
  /** schema.org type. Defaults to the collection's `schemaType`, else `WebPage`. */
  type?: string
}

/**
 * schema.org structured data for a document (`collection.schemaType`, e.g.
 * `BlogPosting`, or `WebPage`). Pass the result to `cmsHead({ jsonLd })` or
 * render it yourself.
 */
export function cmsJsonLd<TDoc extends object = Doc>(
  doc: TDoc | null | undefined,
  options?: CmsJsonLdOptions,
): Record<string, unknown> {
  const rec = (doc ?? {}) as Record<string, unknown>
  const collection = resolveCollection(options?.collection)
  const seo = seoOverrides(rec)
  const titleField = collection?.titleField ?? 'title'
  const type = options?.type ?? collection?.schemaType ?? 'WebPage'
  const isArticle = isArticleSchemaType(type)
  const image = absoluteUrl(
    seo.image ?? resolveImage(rec, collection),
    options?.url,
  )
  const out: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': type,
    [isArticle ? 'headline' : 'name']:
      seo.title ?? (str(rec[titleField]) || str(rec.title)),
  }
  const description = seo.description ?? resolveDescription(rec, collection)
  if (description) out.description = description
  if (image) out.image = image
  if (options?.url) {
    out.url = options.url
    if (isArticle) out.mainEntityOfPage = options.url
  }
  const published = resolveDate(rec, collection)
  if (published) out.datePublished = published
  const modified = str(rec._updatedAt)
  if (modified) out.dateModified = modified
  const bylineField = collection ? getBylineField(collection) : 'author'
  const author = bylineField ? str(rec[bylineField]) : ''
  if (author && isArticle) out.author = { '@type': 'Person', name: author }
  if (options?.siteName && isArticle) {
    out.publisher = { '@type': 'Organization', name: options.siteName }
  }
  return out
}

/** `<` is escaped so document text can never close the `<script>` early. */
function jsonLdScript(data: Record<string, unknown>) {
  return {
    type: 'application/ld+json',
    children: JSON.stringify(data).replace(/</g, '\\u003c'),
  }
}

function absoluteUrl(src: string, base?: string): string {
  if (!src || !base || !src.startsWith('/')) return src
  try {
    return new URL(src, base).toString()
  } catch {
    return src
  }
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

function resolveDescription(
  doc: Record<string, unknown>,
  collection?: Collection,
): string {
  if (collection?.summaryField) return str(doc[collection.summaryField])
  const summaryField = collection ? getSummaryField(collection) : undefined
  if (summaryField) {
    const val = str(doc[summaryField])
    if (val) return val
  }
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
  if (collection?.imageField) return str(doc[collection.imageField])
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

function resolveDate(
  doc: Record<string, unknown>,
  collection?: Collection,
): string {
  if (collection?.dateField) return str(doc[collection.dateField])
  return str(doc.publishedDate) || str(doc.publishAt) || str(doc.date)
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
  const seo = seoOverrides(rec)
  const titleField = collection?.titleField ?? 'title'
  const rawDocTitle = rec ? str(rec[titleField]) || str(rec.title) : ''
  const pageTitle = options?.title ?? seo.title ?? rawDocTitle
  const canonicalUrl = options?.canonicalUrl ?? seo.canonical
  const fullTitle =
    pageTitle && siteName && pageTitle !== siteName
      ? `${pageTitle} · ${siteName}`
      : pageTitle || siteName

  const description =
    options?.description ??
    seo.description ??
    (rec ? resolveDescription(rec, collection) : '')
  const image = absoluteUrl(
    options?.image ?? seo.image ?? (rec ? resolveImage(rec, collection) : ''),
    canonicalUrl,
  )
  const ogType =
    options?.type ??
    (isArticleSchemaType(collection?.schemaType) ? 'article' : 'website')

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
  if (canonicalUrl) {
    meta.push({ property: 'og:url', content: canonicalUrl })
  }

  const noIndexDrafts = options?.noIndexDrafts ?? true
  if (
    options?.noindex ||
    (noIndexDrafts && rec && !rec.published) ||
    seo.noindex
  ) {
    meta.push({ name: 'robots', content: 'noindex, nofollow' })
  }

  const links: Array<Record<string, string>> = []
  if (canonicalUrl) {
    links.push({ rel: 'canonical', href: canonicalUrl })
  }

  const scripts: CmsHeadResult['scripts'] = []
  if (options?.jsonLd && rec) {
    scripts.push(
      jsonLdScript(
        options.jsonLd === true
          ? cmsJsonLd(rec, {
              collection,
              url: canonicalUrl,
              siteName,
            })
          : options.jsonLd,
      ),
    )
  }

  return { meta, links, scripts }
}
