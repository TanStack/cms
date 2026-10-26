import { sanitizeCollectionName } from '../schema-infer/infer'
import type {
  ExtractedSeoMeta,
  RedirectMapping,
  WpIrEntity,
} from '../types'

export function extractLegacyPath(permalink: string): string {
  if (!permalink) return '/'
  const trimmed = permalink.trim()
  if (trimmed.startsWith('/')) {
    return trimmed
  }
  try {
    const parsed = new URL(trimmed)
    return `${parsed.pathname}${parsed.search}` || '/'
  } catch {
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  }
}

export function computeNewRoutePath(entity: WpIrEntity): string {
  const cleanSlug = entity.slug.replace(/^\/+|\/+$/g, '') || `item-${entity.wpId}`
  if (entity.postType === 'page') {
    return `/p/${cleanSlug}`
  }
  if (entity.postType === 'post') {
    return `/post/${cleanSlug}`
  }
  const col = sanitizeCollectionName(entity.postType)
  return `/c/${col}/${cleanSlug}`
}

function cleanYoastTemplateVars(
  raw: string,
  entityTitle: string,
  siteTitle = '',
): string {
  return raw
    .replace(/%%title%%/gi, entityTitle)
    .replace(/%%sitename%%/gi, siteTitle)
    .replace(/%%sep%%/gi, '·')
    .replace(/%%page%%/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Extracts and normalizes Yoast SEO and RankMath metadata from `entity.meta`.
 */
export function extractSeoMetadata(
  entity: WpIrEntity,
  options?: {
    siteTitle?: string
    attachmentIdToUrl?: ReadonlyMap<number, string>
  },
): ExtractedSeoMeta {
  const meta = entity.meta
  const rawTitle =
    (typeof meta._yoast_wpseo_title === 'string' && meta._yoast_wpseo_title) ||
    (typeof meta.rank_math_title === 'string' && meta.rank_math_title) ||
    ''
  const rawDesc =
    (typeof meta._yoast_wpseo_metadesc === 'string' &&
      meta._yoast_wpseo_metadesc) ||
    (typeof meta.rank_math_description === 'string' &&
      meta.rank_math_description) ||
    ''
  const canonicalUrl =
    (typeof meta._yoast_wpseo_canonical === 'string' &&
      meta._yoast_wpseo_canonical.trim()) ||
    (typeof meta.rank_math_canonical_url === 'string' &&
      meta.rank_math_canonical_url.trim()) ||
    undefined

  let ogImage =
    (typeof meta['_yoast_wpseo_opengraph-image'] === 'string' &&
      meta['_yoast_wpseo_opengraph-image'].trim()) ||
    (typeof meta.rank_math_facebook_image === 'string' &&
      meta.rank_math_facebook_image.trim()) ||
    undefined

  if (!ogImage && meta._thumbnail_id !== undefined) {
    const thumbId = Number(meta._thumbnail_id)
    if (!Number.isNaN(thumbId) && options?.attachmentIdToUrl?.has(thumbId)) {
      ogImage = options.attachmentIdToUrl.get(thumbId)
    }
  }

  const noIndex =
    meta['_yoast_wpseo_meta-robots-noindex'] === '1' ||
    meta['_yoast_wpseo_meta-robots-noindex'] === 1 ||
    (Array.isArray(meta.rank_math_robots) &&
      meta.rank_math_robots.includes('noindex')) ||
    (typeof meta.rank_math_robots === 'string' &&
      meta.rank_math_robots.includes('noindex'))

  const metaTitle = rawTitle
    ? cleanYoastTemplateVars(rawTitle, entity.title, options?.siteTitle).slice(
        0,
        70,
      )
    : entity.title.slice(0, 70)

  const metaDescription = rawDesc
    ? cleanYoastTemplateVars(rawDesc, entity.title, options?.siteTitle).slice(
        0,
        160,
      )
    : ''

  const jsonLdType: ExtractedSeoMeta['jsonLdType'] =
    entity.postType === 'page'
      ? 'WebPage'
      : entity.postType === 'product'
        ? 'Product'
        : 'Article'

  return {
    metaTitle,
    metaDescription,
    ...(canonicalUrl ? { canonicalUrl } : {}),
    ...(ogImage ? { ogImage } : {}),
    noIndex,
    jsonLdType,
  }
}

/**
 * Compiles 301 permanent redirects for every migrated entity whose legacy WordPress
 * permalink path (`/%year%/%monthnum%/%postname%/`, `/?p=123`, trailing slash, or
 * `_wp_old_slug`) differs from its new TanStack Start route path.
 */
export function compileRedirects(
  entities: ReadonlyArray<WpIrEntity>,
): Array<RedirectMapping> {
  const redirects: Array<RedirectMapping> = []
  const seenFrom = new Set<string>()

  const addRedirect = (
    fromPath: string,
    toPath: string,
    entity: WpIrEntity,
  ) => {
    const cleanFrom = fromPath.trim()
    if (!cleanFrom.startsWith('/') || cleanFrom === toPath) return
    if (seenFrom.has(cleanFrom)) return
    seenFrom.add(cleanFrom)
    redirects.push({
      from: cleanFrom,
      to: toPath,
      statusCode: 301,
      permanent: true,
      wpId: entity.wpId,
      postType: entity.postType,
    })
  }

  for (const entity of entities) {
    if (
      entity.postType === 'attachment' ||
      entity.postType === 'nav_menu_item' ||
      entity.postType === 'acf-field-group' ||
      entity.postType === 'acf-field' ||
      entity.postType === 'wpcf7_contact_form'
    ) {
      continue
    }
    if (entity.status !== 'publish') continue

    const targetPath = computeNewRoutePath(entity)
    const legacyPath = extractLegacyPath(entity.legacyPermalink)

    if (legacyPath && legacyPath !== '/' && legacyPath !== targetPath) {
      addRedirect(legacyPath, targetPath, entity)
      // Also register bare path without trailing slash if legacyPath had trailing slash
      if (legacyPath.length > 1 && legacyPath.endsWith('/')) {
        const withoutSlash = legacyPath.replace(/\/+$/, '')
        if (withoutSlash && withoutSlash !== targetPath) {
          addRedirect(withoutSlash, targetPath, entity)
        }
      }
    }

    // Also preserve `_wp_old_slug` if present
    const oldSlug = entity.meta._wp_old_slug
    if (typeof oldSlug === 'string' && oldSlug.trim()) {
      addRedirect(`/${oldSlug.trim().replace(/^\/+/, '')}`, targetPath, entity)
    }
  }

  return redirects
}
