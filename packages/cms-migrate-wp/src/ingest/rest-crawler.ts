import type { WpIrEntity, WpSiteMetadata, WpTaxonomyTerm } from '../types'

export interface RestCrawlerOptions {
  url: string
  fetchFn?: typeof fetch
  perPage?: number
  maxPages?: number
  maxRetries?: number
  baseBackoffMs?: number
}

interface WpRestTerm {
  id: number
  name: string
  slug: string
  taxonomy: string
}

interface WpRestPost {
  id: number
  date_gmt?: string
  date?: string
  slug: string
  status?: string
  type?: string
  link?: string
  title?: { rendered?: string }
  content?: { rendered?: string }
  excerpt?: { rendered?: string }
  author?: number
  parent?: number
  featured_media?: number
  source_url?: string
  categories?: Array<number>
  tags?: Array<number>
  acf?: Record<string, unknown>
  meta?: Record<string, unknown>
  yoast_head_json?: {
    title?: string
    description?: string
    canonical?: string
    og_image?: Array<{ url?: string }>
    robots?: { index?: string }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchJsonWithBackoff<T>(
  url: string,
  fetchFn: typeof fetch,
  maxRetries: number,
  baseBackoffMs: number,
): Promise<{ data: T | null; totalPages: number }> {
  let attempt = 0
  for (;;) {
    const res = await fetchFn(url, {
      headers: { Accept: 'application/json' },
    })
    if (res.status === 429 || res.status === 503) {
      if (attempt >= maxRetries) {
        throw new Error(`WP REST API rate limit exceeded for ${url}`)
      }
      const retryAfter = Number.parseInt(
        res.headers.get('retry-after') ?? '',
        10,
      )
      const waitMs =
        !Number.isNaN(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : baseBackoffMs * 2 ** attempt
      attempt++
      await sleep(waitMs)
      continue
    }
    if (!res.ok) {
      return { data: null, totalPages: 0 }
    }
    const totalPages = Number.parseInt(
      res.headers.get('x-wp-totalpages') ?? '1',
      10,
    )
    const data = (await res.json()) as T
    return {
      data,
      totalPages: Number.isNaN(totalPages) ? 1 : Math.max(1, totalPages),
    }
  }
}

async function fetchAllPaginated<T>(
  endpointUrl: string,
  fetchFn: typeof fetch,
  perPage: number,
  maxPages: number,
  maxRetries: number,
  baseBackoffMs: number,
): Promise<Array<T>> {
  const results: Array<T> = []
  let page = 1
  for (;;) {
    const sep = endpointUrl.includes('?') ? '&' : '?'
    const pageUrl = `${endpointUrl}${sep}per_page=${perPage}&page=${page}`
    const { data, totalPages } = await fetchJsonWithBackoff<Array<T>>(
      pageUrl,
      fetchFn,
      maxRetries,
      baseBackoffMs,
    )
    if (!Array.isArray(data) || data.length === 0) break
    results.push(...data)
    if (page >= totalPages || page >= maxPages) break
    page++
  }
  return results
}

/**
 * Crawls a live WordPress site via `/wp-json/wp/v2/*` (plus `/sitemap.xml` discovery)
 * with pagination and rate-limit backoff, emitting normalized `WpIrEntity` records.
 */
export async function crawlWpRestApi(
  options: RestCrawlerOptions,
): Promise<{ site: WpSiteMetadata; entities: Array<WpIrEntity> }> {
  const fetchFn = options.fetchFn ?? fetch
  const perPage = options.perPage ?? 100
  const maxPages = options.maxPages ?? 50
  const maxRetries = options.maxRetries ?? 3
  const baseBackoffMs = options.baseBackoffMs ?? 10

  const baseUrl = options.url.replace(/\/+$/, '')
  const detectedPlugins = new Set<string>()

  // 1. Fetch site root metadata (/wp-json)
  const rootMeta = await fetchJsonWithBackoff<{
    name?: string
    description?: string
    url?: string
    namespaces?: Array<string>
  }>(`${baseUrl}/wp-json`, fetchFn, maxRetries, baseBackoffMs)

  const namespaces = rootMeta.data?.namespaces ?? []
  if (namespaces.some((ns) => ns.startsWith('yoast/'))) {
    detectedPlugins.add('wordpress-seo')
  }
  if (namespaces.some((ns) => ns.startsWith('contact-form-7/'))) {
    detectedPlugins.add('contact-form-7')
  }
  if (namespaces.some((ns) => ns.startsWith('acf/'))) {
    detectedPlugins.add('advanced-custom-fields')
  }

  const site: WpSiteMetadata = {
    title: rootMeta.data?.name ?? 'WordPress Site',
    description: rootMeta.data?.description ?? '',
    link: rootMeta.data?.url ?? baseUrl,
    authors: {},
    acfFieldGroups: [],
    detectedPlugins: [],
  }

  // 2. Fetch categories & tags for taxonomy resolution
  const termsById = new Map<number, WpTaxonomyTerm>()
  for (const taxEndpoint of ['categories', 'tags']) {
    const terms = await fetchAllPaginated<WpRestTerm>(
      `${baseUrl}/wp-json/wp/v2/${taxEndpoint}`,
      fetchFn,
      perPage,
      maxPages,
      maxRetries,
      baseBackoffMs,
    )
    for (const t of terms) {
      termsById.set(t.id, {
        domain:
          t.taxonomy ||
          (taxEndpoint === 'categories' ? 'category' : 'post_tag'),
        slug: t.slug,
        name: t.name,
      })
    }
  }

  // 3. Discover post types via /wp-json/wp/v2/types
  const typesRes = await fetchJsonWithBackoff<
    Record<string, { slug: string; rest_base?: string }>
  >(`${baseUrl}/wp-json/wp/v2/types`, fetchFn, maxRetries, baseBackoffMs)

  const typeEndpoints: Array<{ postType: string; restBase: string }> = []
  if (typesRes.data && typeof typesRes.data === 'object') {
    for (const [key, val] of Object.entries(typesRes.data)) {
      if (
        [
          'wp_block',
          'wp_template',
          'wp_template_part',
          'wp_navigation',
        ].includes(key)
      ) {
        continue
      }
      typeEndpoints.push({
        postType: val.slug || key,
        restBase: val.rest_base || key,
      })
    }
  } else {
    typeEndpoints.push(
      { postType: 'attachment', restBase: 'media' },
      { postType: 'page', restBase: 'pages' },
      { postType: 'post', restBase: 'posts' },
    )
  }

  const entities: Array<WpIrEntity> = []

  // 4. Crawl each post type endpoint
  for (const { postType, restBase } of typeEndpoints) {
    const items = await fetchAllPaginated<WpRestPost>(
      `${baseUrl}/wp-json/wp/v2/${restBase}`,
      fetchFn,
      perPage,
      maxPages,
      maxRetries,
      baseBackoffMs,
    )

    for (const item of items) {
      const taxonomies: Array<WpTaxonomyTerm> = []
      for (const catId of item.categories ?? []) {
        const term = termsById.get(catId)
        if (term) taxonomies.push(term)
      }
      for (const tagId of item.tags ?? []) {
        const term = termsById.get(tagId)
        if (term) taxonomies.push(term)
      }

      const meta: Record<string, unknown> = {
        ...(item.meta ?? {}),
        ...(item.acf ?? {}),
      }
      if (item.acf && Object.keys(item.acf).length > 0) {
        detectedPlugins.add('advanced-custom-fields')
      }
      if (item.featured_media) {
        meta._thumbnail_id = item.featured_media
      }
      if (item.yoast_head_json) {
        detectedPlugins.add('wordpress-seo')
        if (item.yoast_head_json.title) {
          meta._yoast_wpseo_title = item.yoast_head_json.title
        }
        if (item.yoast_head_json.description) {
          meta._yoast_wpseo_metadesc = item.yoast_head_json.description
        }
        if (item.yoast_head_json.canonical) {
          meta._yoast_wpseo_canonical = item.yoast_head_json.canonical
        }
        if (item.yoast_head_json.og_image?.[0]?.url) {
          meta['_yoast_wpseo_opengraph-image'] =
            item.yoast_head_json.og_image[0].url
        }
        if (item.yoast_head_json.robots?.index === 'noindex') {
          meta['_yoast_wpseo_meta-robots-noindex'] = '1'
        }
      }

      const rawContent = item.content?.rendered ?? ''
      if (rawContent.includes('[contact-form-7')) {
        detectedPlugins.add('contact-form-7')
      }

      const rawDate = item.date_gmt || item.date
      const publishedAt = rawDate
        ? rawDate.endsWith('Z')
          ? rawDate
          : `${rawDate}Z`
        : null

      entities.push({
        wpId: item.id,
        postType: item.type || postType,
        slug: item.slug || `item-${item.id}`,
        status:
          item.status === 'draft' ||
          item.status === 'future' ||
          item.status === 'private'
            ? item.status
            : 'publish',
        publishedAt,
        authorEmail: `author-${item.author ?? 1}@wordpress.local`,
        title: item.title?.rendered ?? item.slug ?? `Item ${item.id}`,
        rawContent,
        excerpt: (item.excerpt?.rendered ?? '')
          .replace(/<\/?p[^>]*>/gi, '')
          .trim(),
        ...(item.parent ? { parentWpId: item.parent } : {}),
        ...(item.source_url ? { attachmentUrl: item.source_url } : {}),
        taxonomies,
        meta,
        legacyPermalink: item.link ?? `${baseUrl}/${item.slug}`,
      })
    }
  }

  site.detectedPlugins = Array.from(detectedPlugins)
  return { site, entities }
}
