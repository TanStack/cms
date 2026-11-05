import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FALLBACK_GENRES,
  TMDB_POSTER_BASE,
  getGenres,
  getRecommendations,
  resetTmdbCache,
  searchTitles,
  tmdbAvailable,
  tmdbPosterUrl,
} from '../src/tmdb.server'
import {
  getTmdbGenres,
  getTmdbRecommendations,
  recommendationsInputSchema,
  searchTitlesInputSchema,
  searchTmdbTitles,
} from '../src/tmdb.functions'

const V3_KEY = '0123456789abcdef0123456789abcdef'
const V4_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.payload.signature'

interface FetchCall {
  url: URL
  headers: Record<string, string>
}

let calls: Array<FetchCall> = []

function stubFetch(respond: (url: URL) => unknown) {
  const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({
      url,
      headers: { ...((init?.headers ?? {}) as Record<string, string>) },
    })
    return new Response(JSON.stringify(respond(url)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

const MOVIE_GENRES = {
  genres: [
    { id: 28, name: 'Action' },
    { id: 18, name: 'Drama' },
  ],
}

const TV_GENRES = {
  genres: [
    { id: 10759, name: 'Action & Adventure' },
    { id: 18, name: 'Drama' },
    { id: 10765, name: 'Sci-Fi & Fantasy' },
  ],
}

function respondGenres(url: URL): unknown {
  if (url.pathname.endsWith('/genre/movie/list')) return MOVIE_GENRES
  if (url.pathname.endsWith('/genre/tv/list')) return TV_GENRES
  throw new Error(`Unexpected TMDB path: ${url.pathname}`)
}

beforeEach(() => {
  calls = []
  resetTmdbCache()
  vi.stubEnv('TMDB_READ_TOKEN', undefined)
  vi.stubEnv('TMDB_API_KEY', undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('tmdb auth selection', () => {
  it('prefers TMDB_READ_TOKEN as a Bearer header over TMDB_API_KEY', async () => {
    vi.stubEnv('TMDB_READ_TOKEN', 'read-token')
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    stubFetch(respondGenres)

    expect(tmdbAvailable()).toBe(true)
    await getGenres()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.headers.authorization).toBe('Bearer read-token')
      expect(call.url.searchParams.has('api_key')).toBe(false)
    }
  })

  it('sends a v3 TMDB_API_KEY as the api_key query param', async () => {
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    stubFetch(respondGenres)

    await getGenres()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.url.searchParams.get('api_key')).toBe(V3_KEY)
      expect(call.headers.authorization).toBeUndefined()
    }
  })

  it('sends a v4 JWT pasted into TMDB_API_KEY as a Bearer header', async () => {
    vi.stubEnv('TMDB_API_KEY', V4_TOKEN)
    stubFetch(respondGenres)

    await getGenres()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.headers.authorization).toBe(`Bearer ${V4_TOKEN}`)
      expect(call.url.searchParams.has('api_key')).toBe(false)
    }
  })
})

describe('getGenres', () => {
  it('merges movie + tv lists, dedupes by name, and sorts', async () => {
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    stubFetch(respondGenres)

    const result = await getGenres()
    expect(result.unavailable).toBe(false)
    expect(result.genres).toEqual([
      { id: 28, name: 'Action' },
      { id: 10759, name: 'Action & Adventure' },
      { id: 18, name: 'Drama' },
      { id: 10765, name: 'Sci-Fi & Fantasy' },
    ])
  })

  it('caches the merged list in memory', async () => {
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    const mock = stubFetch(respondGenres)

    const first = await getGenres()
    const second = await getGenres()
    expect(second).toEqual(first)
    expect(mock).toHaveBeenCalledTimes(2) // one movie + one tv call, no refetch

    resetTmdbCache()
    await getGenres()
    expect(mock).toHaveBeenCalledTimes(4)
  })

  it('falls back to the static list without credentials', async () => {
    const mock = stubFetch(() => {
      throw new Error('keyless run must not hit the network')
    })

    expect(tmdbAvailable()).toBe(false)
    const result = await getGenres()
    expect(result.unavailable).toBe(true)
    expect(result.genres).toEqual([...FALLBACK_GENRES])
    expect(result.genres.length).toBeGreaterThan(10)
    expect(mock).not.toHaveBeenCalled()
  })
})

describe('searchTitles', () => {
  const longOverview = `  A ${'very '.repeat(60)}long overview\n across lines.  `

  function respondSearch(url: URL): unknown {
    if (url.pathname.endsWith('/search/movie')) {
      return {
        results: [
          {
            id: 603,
            title: 'The Matrix',
            release_date: '1999-03-30',
            poster_path: '/matrix.jpg',
            overview: longOverview,
            genre_ids: [28, 878],
          },
          { id: 999, name: 'tv-shaped record with no movie title' },
        ],
      }
    }
    if (url.pathname.endsWith('/search/tv')) {
      return {
        results: [
          {
            id: 1396,
            name: 'Breaking Bad',
            first_air_date: '2008-01-20',
            poster_path: null,
            overview: 'A chemistry teacher breaks bad.',
            genre_ids: [18, 80],
          },
        ],
      }
    }
    throw new Error(`Unexpected TMDB path: ${url.pathname}`)
  }

  it('shapes movie results and drops records without a title', async () => {
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    stubFetch(respondSearch)

    const result = await searchTitles({ query: 'matrix', medium: 'movie' })
    expect(result.unavailable).toBe(false)
    expect(result.titles).toHaveLength(1)
    const [matrix] = result.titles
    expect(matrix).toMatchObject({
      id: 603,
      medium: 'movie',
      title: 'The Matrix',
      year: 1999,
      posterPath: '/matrix.jpg',
      genreIds: [28, 878],
    })
    expect(matrix!.overview.length).toBeLessThanOrEqual(240)
    expect(matrix!.overview.endsWith('…')).toBe(true)
    expect(matrix!.overview).not.toMatch(/\s{2,}|\n/)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url.searchParams.get('query')).toBe('matrix')
  })

  it('searches both mediums when asked', async () => {
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    stubFetch(respondSearch)

    const result = await searchTitles({ query: 'b', medium: 'both' })
    expect(result.unavailable).toBe(false)
    expect(result.titles.map((title) => `${title.medium}:${title.id}`)).toEqual(
      ['movie:603', 'tv:1396'],
    )
    const bad = result.titles[1]!
    expect(bad).toMatchObject({
      title: 'Breaking Bad',
      year: 2008,
      posterPath: null,
    })
    expect(calls.map((call) => call.url.pathname)).toEqual([
      '/3/search/movie',
      '/3/search/tv',
    ])
  })

  it('interleaves mediums so TV titles survive a flood of movie results for "both"', async () => {
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    stubFetch((url) => {
      if (url.pathname.endsWith('/search/movie')) {
        return {
          results: Array.from({ length: 20 }, (_, index) => ({
            id: 1000 + index,
            title: `Movie ${index}`,
            release_date: '2001-01-01',
          })),
        }
      }
      if (url.pathname.endsWith('/search/tv')) {
        return {
          results: [
            { id: 2001, name: 'Show A', first_air_date: '2010-01-01' },
            { id: 2002, name: 'Show B', first_air_date: '2011-01-01' },
          ],
        }
      }
      throw new Error(`Unexpected TMDB path: ${url.pathname}`)
    })

    const result = await searchTitles({ query: 'flood', medium: 'both' })
    expect(result.unavailable).toBe(false)
    // Round-robin fills: movie, tv, movie, tv, then movies for the rest.
    const mediums = result.titles.map((title) => title.medium)
    expect(mediums.filter((medium) => medium === 'tv')).toHaveLength(2)
    expect(result.titles.slice(0, 4).map((title) => title.medium)).toEqual([
      'movie',
      'tv',
      'movie',
      'tv',
    ])
    expect(result.titles).toHaveLength(10)
  })

  it('returns a typed unavailable result without credentials', async () => {
    const mock = stubFetch(respondSearch)
    const result = await searchTitles({ query: 'matrix', medium: 'movie' })
    expect(result).toEqual({ unavailable: true, titles: [] })
    expect(mock).not.toHaveBeenCalled()
  })
})

describe('getRecommendations', () => {
  it('interleaves per-favorite results, deduping and excluding the favorites', async () => {
    vi.stubEnv('TMDB_API_KEY', V3_KEY)
    stubFetch((url) => {
      if (url.pathname.endsWith('/movie/603/recommendations')) {
        return {
          results: [
            {
              id: 604,
              title: 'The Matrix Reloaded',
              release_date: '2003-05-15',
            },
            { id: 603, title: 'The Matrix', release_date: '1999-03-30' },
            {
              id: 605,
              title: 'The Matrix Revolutions',
              release_date: '2003-11-05',
            },
          ],
        }
      }
      if (url.pathname.endsWith('/tv/1396/recommendations')) {
        return {
          results: [
            {
              id: 60059,
              name: 'Better Call Saul',
              first_air_date: '2015-02-08',
            },
          ],
        }
      }
      throw new Error(`Unexpected TMDB path: ${url.pathname}`)
    })

    const result = await getRecommendations([
      { id: 603, medium: 'movie' },
      { id: 1396, medium: 'tv' },
    ])
    expect(result.unavailable).toBe(false)
    expect(result.titles.map((title) => `${title.medium}:${title.id}`)).toEqual(
      ['movie:604', 'tv:60059', 'movie:605'],
    )
  })

  it('returns a typed unavailable result without credentials', async () => {
    const mock = stubFetch(() => ({}))
    const result = await getRecommendations([{ id: 603, medium: 'movie' }])
    expect(result).toEqual({ unavailable: true, titles: [] })
    expect(mock).not.toHaveBeenCalled()
  })
})

describe('poster helpers', () => {
  it('builds w185 poster urls', () => {
    expect(tmdbPosterUrl('/matrix.jpg')).toBe(`${TMDB_POSTER_BASE}/matrix.jpg`)
    expect(tmdbPosterUrl(null)).toBeNull()
  })
})

describe('tmdb server functions', () => {
  it('exposes the three wrappers', () => {
    expect(typeof getTmdbGenres).toBe('function')
    expect(typeof searchTmdbTitles).toBe('function')
    expect(typeof getTmdbRecommendations).toBe('function')
  })

  it('validates inputs with zod', () => {
    expect(
      searchTitlesInputSchema.safeParse({ query: 'matrix', medium: 'movie' })
        .success,
    ).toBe(true)
    expect(
      searchTitlesInputSchema.safeParse({ query: '', medium: 'movie' }).success,
    ).toBe(false)
    expect(
      searchTitlesInputSchema.safeParse({ query: 'matrix', medium: 'radio' })
        .success,
    ).toBe(false)
    expect(
      recommendationsInputSchema.safeParse({
        favorites: [{ id: 603, medium: 'movie' }],
      }).success,
    ).toBe(true)
    expect(
      recommendationsInputSchema.safeParse({ favorites: [] }).success,
    ).toBe(false)
    expect(
      recommendationsInputSchema.safeParse({
        favorites: [{ id: 0.5, medium: 'movie' }],
      }).success,
    ).toBe(false)
  })
})
