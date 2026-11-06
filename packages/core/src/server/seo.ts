/**
 * Server-side SEO: `sitemap.xml`, `robots.txt`, and redirect lookup.
 */
import { adminBasePath, getCmsConfig } from '../config'
import { collections } from '../schema'
import { documentPath, hasDocumentPath } from '../locator'
import { isSafeRedirectTarget, seoOverrides } from '../lib/seo'
import { publicContext, systemContext } from './access-context'
import { queryDocumentsAs } from './store'

const PAGE = 500
/** Redirects apply whether or not the redirect document is published. */
const REDIRECT_READ = systemContext('redirect lookup')

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** `seo.siteUrl` from config, else the request origin; no trailing slash. */
export function resolveSiteUrl(request?: Request): string {
  const configured = getCmsConfig().seo?.siteUrl
  const base = configured ?? (request ? new URL(request.url).origin : '')
  return base.replace(/\/+$/, '')
}

export interface SitemapEntry {
  loc: string
  lastmod?: string
}

/**
 * Every published document of collections with a URL (`path` or
 * `publicPrefix`), minus
 * `seo.noindex` documents and those with a canonical URL elsewhere.
 */
export async function listSitemapEntries(
  siteUrl: string,
): Promise<Array<SitemapEntry>> {
  const out: Array<SitemapEntry> = []
  for (const collection of Object.values(collections())) {
    if (!hasDocumentPath(collection)) continue
    for (let offset = 0; ; offset += PAGE) {
      const page = await queryDocumentsAs(publicContext(), {
        collection: collection.name,
        limit: PAGE,
        offset,
      })
      for (const item of page.items) {
        const seo = seoOverrides(item.doc)
        if (seo.noindex) continue
        const path = documentPath(collection, item.doc, item.id)
        if (!path) continue
        const loc = /^https?:\/\//.test(path) ? path : `${siteUrl}${path}`
        if (seo.canonical && seo.canonical !== loc) continue
        const lastmod =
          typeof item.doc._updatedAt === 'string'
            ? item.doc._updatedAt
            : undefined
        out.push({ loc, lastmod })
      }
      if (page.items.length < PAGE) break
    }
  }
  return out
}

export async function buildSitemap(siteUrl: string): Promise<string> {
  const entries = await listSitemapEntries(siteUrl)
  const urls = entries
    .map(
      (e) =>
        `  <url><loc>${escapeXml(e.loc)}</loc>${e.lastmod ? `<lastmod>${escapeXml(e.lastmod)}</lastmod>` : ''}</url>`,
    )
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
}

/** Admin and API paths are never meant to be crawled. */
export const DEFAULT_ROBOTS_DISALLOW = [
  '/api/',
  '/content',
  '/edit/',
  '/agent',
  '/review',
  '/settings',
]

export function buildRobots(siteUrl: string): string {
  const seo = getCmsConfig().seo
  if (typeof seo?.robots === 'string') return seo.robots
  const base = adminBasePath()
  const disallow = [
    ...(base ? ['/api/', `${base}/`] : DEFAULT_ROBOTS_DISALLOW),
    ...(seo?.robots?.disallow ?? []),
  ]
  const lines = [
    'User-agent: *',
    'Allow: /',
    ...disallow.map((d) => `Disallow: ${d}`),
  ]
  if (seo?.sitemap !== false && siteUrl) {
    lines.push('', `Sitemap: ${siteUrl}/sitemap.xml`)
  }
  return `${lines.join('\n')}\n`
}

export interface RedirectMatch {
  to: string
  status: 301 | 302
}

/** Look a path up in the redirects collection (exact, then without a trailing slash). */
export async function resolveRedirect(
  pathname: string,
): Promise<RedirectMatch | null> {
  const name = getCmsConfig().seo?.redirectsCollection ?? 'redirect'
  if (!collections()[name]) return null
  const candidates = [pathname]
  if (pathname.length > 1 && pathname.endsWith('/')) {
    candidates.push(pathname.replace(/\/+$/, ''))
  }
  for (const from of candidates) {
    const { items } = await queryDocumentsAs(REDIRECT_READ, {
      collection: name,
      where: { from },
      limit: 1,
    })
    const doc = items[0]?.doc
    const to = typeof doc?.to === 'string' ? doc.to.trim() : ''
    if (to && to !== pathname && isSafeRedirectTarget(to)) {
      return { to, status: doc?.permanent === false ? 302 : 301 }
    }
  }
  return null
}
