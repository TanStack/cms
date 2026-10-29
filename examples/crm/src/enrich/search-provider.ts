/**
 * Search + URL extraction seam for enrichment (§5.6–§5.7).
 *
 * - Primary search + contents: **Exa** (`EXA_API_KEY`, `https://api.exa.ai/search`)
 * - Alternative / fallback: **Tavily** (`TAVILY_API_KEY`, `https://api.tavily.com/search` & `/extract`)
 * - Deterministic known-identity fetchers:
 *   - GitHub public profile + repos (`https://api.github.com/users/<handle>`)
 *   - Bluesky public profile (`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile`)
 *   - Direct HTML/Markdown fetch with tag stripping
 *
 * Every result and URL passes through `allowlist.ts` (`isAllowedSourceUrl` +
 * `scrubPersonalContactInfo`), and per-run call caps enforce the Quick /
 * Deep / Refresh budgets (§5.4, §5.6).
 */
import {
  FORBIDDEN_HOSTS,
  assertAllowedSourceUrl,
  isAllowedSourceUrl,
  scrubPersonalContactInfo,
} from './allowlist'

export type EnrichmentDepth = 'quick' | 'deep' | 'refresh'

export interface EnrichmentBudget {
  depth: EnrichmentDepth
  maxSearches: number
  maxExtracts: number
  maxIterations: number
  maxCostUsd: number
  searchesUsed: number
  extractsUsed: number
}

export const DEPTH_BUDGETS: Record<
  EnrichmentDepth,
  Omit<EnrichmentBudget, 'searchesUsed' | 'extractsUsed'>
> = {
  quick: {
    depth: 'quick',
    maxSearches: 8,
    maxExtracts: 5,
    maxIterations: 10,
    maxCostUsd: 0.1,
  },
  deep: {
    depth: 'deep',
    maxSearches: 25,
    maxExtracts: 15,
    maxIterations: 30,
    maxCostUsd: 1.0,
  },
  refresh: {
    depth: 'refresh',
    maxSearches: 10,
    maxExtracts: 6,
    maxIterations: 15,
    maxCostUsd: 0.25,
  },
}

export function createBudgetTracker(depth: EnrichmentDepth = 'deep'): EnrichmentBudget {
  return {
    ...DEPTH_BUDGETS[depth],
    searchesUsed: 0,
    extractsUsed: 0,
  }
}

export interface SearchHit {
  title: string
  url: string
  snippet: string
  publishedDate?: string
}

export interface ExtractedPage {
  url: string
  title?: string
  content: string
  fetchedAt: string
}

export interface SearchOptions {
  maxResults?: number
  includeDomains?: Array<string>
}

export interface SearchProvider {
  name: string
  search: (query: string, opts?: SearchOptions) => Promise<Array<SearchHit>>
  extract: (url: string) => Promise<ExtractedPage>
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Deterministic direct fetch for known public identities (GitHub, Bluesky, or
 * a person's own website). Free and highest confidence (§5.7).
 */
export async function fetchKnownIdentity(url: string): Promise<ExtractedPage> {
  assertAllowedSourceUrl(url)
  const parsed = new URL(url)
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const fetchedAt = new Date().toISOString().slice(0, 10)

  // GitHub profile URL -> GitHub REST API
  if (host === 'github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts.length === 1) {
      const handle = parts[0]!
      const res = await fetch(`https://api.github.com/users/${handle}`, {
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'tanstack-cms-crm-example',
        },
      })
      if (res.ok) {
        const profile = (await res.json()) as Record<string, unknown>
        const reposRes = await fetch(
          `https://api.github.com/users/${handle}/repos?sort=updated&per_page=8`,
          {
            headers: {
              accept: 'application/vnd.github+json',
              'user-agent': 'tanstack-cms-crm-example',
            },
          },
        )
        const repos = reposRes.ok
          ? ((await reposRes.json()) as Array<Record<string, unknown>>)
          : []
        const summary = [
          `GitHub user: ${String(profile.login ?? handle)} (${String(profile.name ?? '')})`,
          `Bio: ${String(profile.bio ?? '')}`,
          `Company: ${String(profile.company ?? '')}`,
          `Location: ${String(profile.location ?? '')}`,
          `Blog: ${String(profile.blog ?? '')}`,
          `Top repositories:`,
          ...repos.map(
            (r) =>
              `- ${String(r.name)}: ${String(r.description ?? '')} (${String(r.html_url ?? '')})`,
          ),
        ].join('\n')
        return {
          url,
          title: `GitHub: ${handle}`,
          content: scrubPersonalContactInfo(summary),
          fetchedAt,
        }
      }
    }
  }

  // Bluesky profile URL -> ATProto public API
  if (host === 'bsky.app' && parsed.pathname.startsWith('/profile/')) {
    const actor = parsed.pathname.replace('/profile/', '').split('/')[0]
    if (actor) {
      const apiUrl = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`
      const res = await fetch(apiUrl)
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>
        const text = [
          `Bluesky handle: ${String(data.handle ?? actor)}`,
          `Display name: ${String(data.displayName ?? '')}`,
          `Description: ${String(data.description ?? '')}`,
        ].join('\n')
        return {
          url,
          title: `Bluesky: ${actor}`,
          content: scrubPersonalContactInfo(text),
          fetchedAt,
        }
      }
    }
  }

  const res = await fetch(url, {
    headers: { 'user-agent': 'tanstack-cms-crm-example/1.0' },
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`)
  }
  const raw = await res.text()
  const content = scrubPersonalContactInfo(htmlToPlainText(raw)).slice(0, 12000)
  return { url, content, fetchedAt }
}

export function createExaSearchProvider(
  apiKey = process.env.EXA_API_KEY,
): SearchProvider {
  return {
    name: 'exa',
    async search(query, opts) {
      if (!apiKey) {
        throw new Error(
          'EXA_API_KEY is not set. Configure EXA_API_KEY or set SEARCH_PROVIDER=mock for offline testing.',
        )
      }
      const res = await fetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({
          query,
          numResults: opts?.maxResults ?? 6,
          excludeDomains: [...FORBIDDEN_HOSTS],
          ...(opts?.includeDomains?.length
            ? { includeDomains: opts.includeDomains }
            : {}),
          contents: {
            text: { maxCharacters: 1500 },
          },
        }),
      })
      if (!res.ok) {
        throw new Error(`Exa search failed with HTTP ${res.status}`)
      }
      const body = (await res.json()) as {
        results?: Array<{
          title?: string
          url?: string
          text?: string
          publishedDate?: string
        }>
      }
      return (body.results ?? [])
        .filter((r): r is { url: string; title?: string; text?: string; publishedDate?: string } =>
          Boolean(r.url && isAllowedSourceUrl(r.url).allowed),
        )
        .map((r) => ({
          title: r.title ?? r.url,
          url: r.url,
          snippet: scrubPersonalContactInfo(r.text ?? '').slice(0, 1200),
          ...(r.publishedDate ? { publishedDate: r.publishedDate } : {}),
        }))
    },
    async extract(url) {
      assertAllowedSourceUrl(url)
      if (!apiKey) {
        return fetchKnownIdentity(url)
      }
      try {
        const res = await fetch('https://api.exa.ai/contents', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
          },
          body: JSON.stringify({
            urls: [url],
            text: { maxCharacters: 8000 },
          }),
        })
        if (res.ok) {
          const body = (await res.json()) as {
            results?: Array<{ url?: string; title?: string; text?: string }>
          }
          const first = body.results?.[0]
          if (first?.text) {
            return {
              url,
              title: first.title,
              content: scrubPersonalContactInfo(first.text),
              fetchedAt: new Date().toISOString().slice(0, 10),
            }
          }
        }
      } catch {
        // Fall through to direct fetch
      }
      return fetchKnownIdentity(url)
    },
  }
}

export function createTavilySearchProvider(
  apiKey = process.env.TAVILY_API_KEY,
): SearchProvider {
  return {
    name: 'tavily',
    async search(query, opts) {
      if (!apiKey) {
        throw new Error('TAVILY_API_KEY is not set.')
      }
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query,
          max_results: opts?.maxResults ?? 6,
          exclude_domains: [...FORBIDDEN_HOSTS],
          ...(opts?.includeDomains?.length
            ? { include_domains: opts.includeDomains }
            : {}),
        }),
      })
      if (!res.ok) {
        throw new Error(`Tavily search failed with HTTP ${res.status}`)
      }
      const body = (await res.json()) as {
        results?: Array<{
          title?: string
          url?: string
          content?: string
          published_date?: string
        }>
      }
      return (body.results ?? [])
        .filter((r): r is { url: string; title?: string; content?: string; published_date?: string } =>
          Boolean(r.url && isAllowedSourceUrl(r.url).allowed),
        )
        .map((r) => ({
          title: r.title ?? r.url,
          url: r.url,
          snippet: scrubPersonalContactInfo(r.content ?? '').slice(0, 1200),
          ...(r.published_date ? { publishedDate: r.published_date } : {}),
        }))
    },
    async extract(url) {
      assertAllowedSourceUrl(url)
      if (!apiKey) {
        return fetchKnownIdentity(url)
      }
      try {
        const res = await fetch('https://api.tavily.com/extract', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({ urls: [url] }),
        })
        if (res.ok) {
          const body = (await res.json()) as {
            results?: Array<{ url?: string; raw_content?: string }>
          }
          const first = body.results?.[0]
          if (first?.raw_content) {
            return {
              url,
              content: scrubPersonalContactInfo(first.raw_content).slice(0, 8000),
              fetchedAt: new Date().toISOString().slice(0, 10),
            }
          }
        }
      } catch {
        // Fall through to direct fetch
      }
      return fetchKnownIdentity(url)
    },
  }
}

let customProviderOverride: SearchProvider | null = null

export function setSearchProviderOverride(provider: SearchProvider | null): void {
  customProviderOverride = provider
}

export function getSearchProvider(): SearchProvider {
  if (customProviderOverride) return customProviderOverride
  const choice = (process.env.SEARCH_PROVIDER ?? 'exa').toLowerCase()
  if (choice === 'tavily') return createTavilySearchProvider()
  return createExaSearchProvider()
}
