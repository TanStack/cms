import { queryOptions } from '@tanstack/react-query'
import {
  getTmdbGenres,
  getTmdbRecommendations,
  searchTmdbTitles,
} from './tmdb.functions'
import type { TmdbFavoriteRef, TmdbMedium } from './tmdb.server'

/**
 * TanStack Query option factories shared by the TMDB controls (`useQuery`),
 * the completion screen, and route loaders (`queryClient.ensureQueryData`).
 * Every query runs through a server function — the TMDB key never ships to
 * the browser; only the type imports above touch `tmdb.server.ts`.
 */

/** Client-safe poster URL base (mirrors `TMDB_POSTER_BASE` in tmdb.server.ts). */
const POSTER_BASE = 'https://image.tmdb.org/t/p/w185'

export function posterUrl(posterPath: string | null): string | null {
  return posterPath ? `${POSTER_BASE}${posterPath}` : null
}

/** Movie + TV genres — the server caches for an hour, so match that here. */
export const tmdbGenresQuery = queryOptions({
  queryKey: ['tmdb', 'genres'],
  queryFn: () => getTmdbGenres(),
  staleTime: 60 * 60 * 1000,
})

/** Text search, keyed by medium + query so each debounced input is cached. */
export function tmdbTitleSearchQuery(query: string, medium: TmdbMedium) {
  return queryOptions({
    queryKey: ['tmdb', 'search', medium, query],
    queryFn: () => searchTmdbTitles({ data: { query, medium } }),
    staleTime: 5 * 60 * 1000,
  })
}

/** Recommendations for the picked favorites — drives the completion watchlist. */
export function tmdbRecommendationsQuery(favorites: Array<TmdbFavoriteRef>) {
  return queryOptions({
    queryKey: ['tmdb', 'recommendations', favorites],
    queryFn: () => getTmdbRecommendations({ data: { favorites } }),
    staleTime: 5 * 60 * 1000,
  })
}
