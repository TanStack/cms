import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

const mediumSchema = z.enum(['movie', 'tv'])

export const searchTitlesInputSchema = z.object({
  query: z.string().min(1),
  medium: z.union([mediumSchema, z.literal('both')]),
})

export const favoriteRefSchema = z.object({
  id: z.number().int().positive(),
  medium: mediumSchema,
})

export const recommendationsInputSchema = z.object({
  favorites: z.array(favoriteRefSchema).min(1).max(10),
})

/** Movie + TV genres (merged, deduped, cached). Keyless → static fallback list. */
export const getTmdbGenres = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { getGenres } = await import('./tmdb.server')
    return getGenres()
  },
)

/** Text search over TMDB movies and/or TV shows. The key stays on the server. */
export const searchTmdbTitles = createServerFn({ method: 'GET' })
  .validator(searchTitlesInputSchema)
  .handler(async ({ data }) => {
    const { searchTitles } = await import('./tmdb.server')
    return searchTitles(data)
  })

/** Recommendations for the picked favorites — drives the completion watchlist. */
export const getTmdbRecommendations = createServerFn({ method: 'POST' })
  .validator(recommendationsInputSchema)
  .handler(async ({ data }) => {
    const { getRecommendations } = await import('./tmdb.server')
    return getRecommendations(data.favorites)
  })
