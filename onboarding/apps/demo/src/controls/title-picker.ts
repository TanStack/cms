import { z } from 'zod'
import type { OnboardingControlDef } from '@tanstack/onboarding-core'

export const MAX_FAVORITES = 5

/**
 * A picked favorite. `id` is the TMDB id — `null` marks a free-text favorite
 * entered while the demo runs keyless (no recommendations for those).
 */
export const favoriteTitleSchema = z.object({
  id: z.number().int().positive().nullable(),
  title: z.string().min(1),
  year: z.number().int().nullable(),
})

export type FavoriteTitle = z.infer<typeof favoriteTitleSchema>

export const favoritesSchema = z
  .array(favoriteTitleSchema)
  .min(1, 'Pick at least one title')
  .max(MAX_FAVORITES, `Pick at most ${MAX_FAVORITES} titles`)

/** A control-step value as a favorites list (tolerates unset / foreign shapes). */
export function favoritesValue(value: unknown): Array<FavoriteTitle> {
  const parsed = favoritesSchema.safeParse(value)
  return parsed.success ? parsed.data : []
}

/**
 * Debounced TMDB search picker, shared by the favorite-movies and
 * favorite-shows steps — the step's `path` (`favoriteMovies` vs
 * `favoriteShows`) parameterizes the medium. The matching `set_favorite_*`
 * tools are registered per-instance in `flows/entertainment.ts`.
 */
export const titlePickerControl: OnboardingControlDef<Array<FavoriteTitle>> = {
  id: 'tmdb.titlePicker',
  schema: favoritesSchema,
}
