/**
 * TMDB `/3` helpers — server only. Credentials come from the environment and
 * never reach the browser: all calls route through the server functions in
 * `tmdb.functions.ts`.
 *
 * Auth, in preference order:
 * 1. `TMDB_READ_TOKEN` — v4 Read Access Token, sent as `Authorization: Bearer`.
 * 2. `TMDB_API_KEY` — either a v3 key (32-char hex, sent as `?api_key=`) or a
 *    v4 token pasted in the same slot (JWTs start with `eyJ`, sent as Bearer).
 *
 * With neither set, every helper returns `{ unavailable: true }` (genres fall
 * back to a static list) so the demo still runs keyless.
 */

const TMDB_API_BASE = 'https://api.themoviedb.org/3'

export const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w185'

export type TmdbMedium = 'movie' | 'tv'

export interface TmdbGenre {
  id: number
  name: string
}

export interface TmdbTitle {
  id: number
  medium: TmdbMedium
  title: string
  year: number | null
  posterPath: string | null
  overview: string
  genreIds: Array<number>
}

export type TmdbGenresResult =
  | { unavailable: false; genres: Array<TmdbGenre> }
  | { unavailable: true; genres: Array<TmdbGenre> }

export type TmdbTitlesResult =
  | { unavailable: false; titles: Array<TmdbTitle> }
  | { unavailable: true; titles: Array<TmdbTitle> }

export interface SearchTitlesInput {
  query: string
  medium: TmdbMedium | 'both'
}

export interface TmdbFavoriteRef {
  id: number
  medium: TmdbMedium
}

/** Full `w185` poster URL for a TMDB `poster_path`, or null when there is no poster. */
export function tmdbPosterUrl(posterPath: string | null): string | null {
  return posterPath ? `${TMDB_POSTER_BASE}${posterPath}` : null
}

type TmdbAuth =
  | { kind: 'bearer'; token: string }
  | { kind: 'apiKey'; key: string }

function resolveAuth(): TmdbAuth | undefined {
  const readToken = process.env.TMDB_READ_TOKEN?.trim()
  if (readToken) return { kind: 'bearer', token: readToken }
  const apiKey = process.env.TMDB_API_KEY?.trim()
  if (!apiKey) return undefined
  // v4 Read Access Tokens are JWTs ("eyJ…") and only work as Bearer auth;
  // v3 keys are 32-char hex and only work as the api_key query param.
  if (apiKey.startsWith('eyJ')) return { kind: 'bearer', token: apiKey }
  return { kind: 'apiKey', key: apiKey }
}

/** Whether TMDB credentials are configured (server-side check). */
export function tmdbAvailable(): boolean {
  return resolveAuth() !== undefined
}

async function tmdbFetch<T>(
  path: string,
  params: Record<string, string>,
  auth: TmdbAuth,
): Promise<T> {
  const url = new URL(`${TMDB_API_BASE}${path}`)
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  const headers: Record<string, string> = { accept: 'application/json' }
  if (auth.kind === 'bearer') {
    headers.authorization = `Bearer ${auth.token}`
  } else {
    url.searchParams.set('api_key', auth.key)
  }
  const response = await fetch(url, { headers })
  if (!response.ok) {
    throw new Error(`TMDB ${path} failed: ${response.status}`)
  }
  return (await response.json()) as T
}

/** Static fallback (real TMDB ids) used when no credentials are configured. */
export const FALLBACK_GENRES: ReadonlyArray<TmdbGenre> = [
  { id: 28, name: 'Action' },
  { id: 12, name: 'Adventure' },
  { id: 16, name: 'Animation' },
  { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' },
  { id: 99, name: 'Documentary' },
  { id: 18, name: 'Drama' },
  { id: 10751, name: 'Family' },
  { id: 14, name: 'Fantasy' },
  { id: 36, name: 'History' },
  { id: 27, name: 'Horror' },
  { id: 10762, name: 'Kids' },
  { id: 10402, name: 'Music' },
  { id: 9648, name: 'Mystery' },
  { id: 10764, name: 'Reality' },
  { id: 10749, name: 'Romance' },
  { id: 878, name: 'Science Fiction' },
  { id: 53, name: 'Thriller' },
  { id: 10752, name: 'War' },
  { id: 37, name: 'Western' },
]

const GENRES_TTL_MS = 60 * 60 * 1000

let genresCache: { expiresAt: number; result: TmdbGenresResult } | undefined

/** Test hook — clears the in-memory genre cache. */
export function resetTmdbCache(): void {
  genresCache = undefined
}

interface RawGenreList {
  genres?: Array<{ id: number; name: string }>
}

function mergeGenres(lists: Array<RawGenreList>): Array<TmdbGenre> {
  const byName = new Map<string, TmdbGenre>()
  for (const list of lists) {
    for (const genre of list.genres ?? []) {
      const key = genre.name.trim().toLowerCase()
      if (!key || byName.has(key)) continue
      byName.set(key, { id: genre.id, name: genre.name.trim() })
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Movie + TV genres merged and deduped by name, cached in memory for an hour. */
export async function getGenres(): Promise<TmdbGenresResult> {
  const auth = resolveAuth()
  if (!auth) return { unavailable: true, genres: [...FALLBACK_GENRES] }
  if (genresCache && genresCache.expiresAt > Date.now()) {
    return genresCache.result
  }
  const [movie, tv] = await Promise.all([
    tmdbFetch<RawGenreList>('/genre/movie/list', {}, auth),
    tmdbFetch<RawGenreList>('/genre/tv/list', {}, auth),
  ])
  const result: TmdbGenresResult = {
    unavailable: false,
    genres: mergeGenres([movie, tv]),
  }
  genresCache = { expiresAt: Date.now() + GENRES_TTL_MS, result }
  return result
}

const OVERVIEW_MAX = 240

function trimOverview(overview: string): string {
  const collapsed = overview.trim().replace(/\s+/g, ' ')
  if (collapsed.length <= OVERVIEW_MAX) return collapsed
  return `${collapsed.slice(0, OVERVIEW_MAX - 1).trimEnd()}…`
}

interface RawTitle {
  id: number
  title?: string
  name?: string
  release_date?: string
  first_air_date?: string
  poster_path?: string | null
  overview?: string
  genre_ids?: Array<number>
}

interface RawTitlePage {
  results?: Array<RawTitle>
}

function toTitle(raw: RawTitle, medium: TmdbMedium): TmdbTitle | undefined {
  const title = (medium === 'movie' ? raw.title : raw.name)?.trim()
  if (!title) return undefined
  const date = medium === 'movie' ? raw.release_date : raw.first_air_date
  const year = date ? Number.parseInt(date.slice(0, 4), 10) : Number.NaN
  return {
    id: raw.id,
    medium,
    title,
    year: Number.isNaN(year) ? null : year,
    posterPath: raw.poster_path ?? null,
    overview: trimOverview(raw.overview ?? ''),
    genreIds: raw.genre_ids ?? [],
  }
}

const SEARCH_LIMIT = 10

/** Search movies and/or TV shows by text; keyless returns `{ unavailable: true, titles: [] }`. */
export async function searchTitles(
  input: SearchTitlesInput,
): Promise<TmdbTitlesResult> {
  const auth = resolveAuth()
  if (!auth) return { unavailable: true, titles: [] }
  const query = input.query.trim()
  if (!query) return { unavailable: false, titles: [] }
  const mediums: Array<TmdbMedium> =
    input.medium === 'both' ? ['movie', 'tv'] : [input.medium]
  const pages = await Promise.all(
    mediums.map((medium) =>
      tmdbFetch<RawTitlePage>(
        `/search/${medium}`,
        {
          query,
          include_adult: 'false',
          page: '1',
        },
        auth,
      ),
    ),
  )
  const perMedium = pages.map((page, index) =>
    (page.results ?? []).flatMap((raw) => {
      const title = toTitle(raw, mediums[index]!)
      return title ? [title] : []
    }),
  )
  // Interleave round-robin across mediums (mirrors getRecommendations) so a
  // flood of movie results can't crowd out TV titles before the cap — e.g.
  // medium 'both' with 20 movie results still surfaces TV titles.
  const titles: Array<TmdbTitle> = []
  const longest = Math.max(0, ...perMedium.map((list) => list.length))
  for (
    let index = 0;
    index < longest && titles.length < SEARCH_LIMIT;
    index += 1
  ) {
    for (const list of perMedium) {
      const title = list[index]
      if (!title) continue
      titles.push(title)
      if (titles.length >= SEARCH_LIMIT) break
    }
  }
  return { unavailable: false, titles }
}

const RECOMMENDATIONS_LIMIT = 20

/**
 * Recommendations for a set of favorites, interleaved round-robin across the
 * favorites, deduped, with the favorites themselves excluded.
 */
export async function getRecommendations(
  favorites: Array<TmdbFavoriteRef>,
): Promise<TmdbTitlesResult> {
  const auth = resolveAuth()
  if (!auth) return { unavailable: true, titles: [] }
  const pages = await Promise.all(
    favorites.map((favorite) =>
      tmdbFetch<RawTitlePage>(
        `/${favorite.medium}/${favorite.id}/recommendations`,
        { page: '1' },
        auth,
      ),
    ),
  )
  const perFavorite = pages.map((page, index) =>
    (page.results ?? []).flatMap((raw) => {
      const title = toTitle(raw, favorites[index]!.medium)
      return title ? [title] : []
    }),
  )
  const refKey = (medium: TmdbMedium, id: number) => `${medium}:${id}`
  const seen = new Set(favorites.map((ref) => refKey(ref.medium, ref.id)))
  const titles: Array<TmdbTitle> = []
  const longest = Math.max(0, ...perFavorite.map((list) => list.length))
  for (let index = 0; index < longest; index += 1) {
    for (const list of perFavorite) {
      const title = list[index]
      if (!title) continue
      const key = refKey(title.medium, title.id)
      if (seen.has(key)) continue
      seen.add(key)
      titles.push(title)
      if (titles.length >= RECOMMENDATIONS_LIMIT) {
        return { unavailable: false, titles }
      }
    }
  }
  return { unavailable: false, titles }
}
