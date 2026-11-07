import { z } from 'zod'
import {
  controlStep,
  conversationStep,
  defineOnboarding,
  formStep,
  mergeOnboardingFlows,
} from '@tanstack/onboarding-core'
import type { OnboardingToolDef } from '@tanstack/onboarding-core'
import { genresSchema } from '../controls/genre-picker'
import { MAX_FAVORITES, favoritesSchema } from '../controls/title-picker'
import type { FavoriteTitle } from '../controls/title-picker'
import type {
  SearchTitlesInput,
  TmdbMedium,
  TmdbTitlesResult,
} from '../tmdb.server'
import { accountSetup } from './account'

/**
 * Title resolution seam for the TMDB tools: defaults to the
 * `searchTmdbTitles` server function (imported lazily so tests can load this
 * flow without a Start runtime) and is injectable for tests.
 */
export type SearchTitlesFn = (
  input: SearchTitlesInput,
) => Promise<TmdbTitlesResult>

const searchViaServerFn: SearchTitlesFn = async (input) => {
  const { searchTmdbTitles } = await import('../tmdb.functions')
  return searchTmdbTitles({ data: input })
}

/** Read-only TMDB search the model can call before setting favorites. */
export function createSearchTitlesTool(
  search: SearchTitlesFn = searchViaServerFn,
): OnboardingToolDef {
  return {
    name: 'search_titles',
    description:
      'Search TMDB for movies and/or TV shows by text. Read-only: returns candidate titles with their real TMDB ids. Use it to resolve what the user names before calling set_favorite_movies or set_favorite_shows.',
    parameters: z.object({
      query: z.string().min(1),
      medium: z.enum(['movie', 'tv', 'both']),
    }),
    execute: async (args) => {
      // Args were validated against `parameters` before execute runs (C4).
      const input = args as unknown as SearchTitlesInput
      const result = await search(input)
      if (result.unavailable) {
        return { unavailable: true, titles: [] }
      }
      return {
        titles: result.titles.map(({ id, medium, title, year, overview }) => ({
          id,
          medium,
          title,
          year,
          overview,
        })),
      }
    },
  }
}

/** `"Title (1999)"` → query + year hint. */
function parseTitleQuery(raw: string): { query: string; year: number | null } {
  const match = /^(.*?)\s*\((\d{4})\)\s*$/.exec(raw.trim())
  if (match?.[1]) {
    return { query: match[1], year: Number.parseInt(match[2]!, 10) }
  }
  return { query: raw.trim(), year: null }
}

function pickMatch(
  titles: Array<{ id: number; title: string; year: number | null }>,
  query: string,
  year: number | null,
) {
  const wanted = query.toLowerCase()
  return (
    titles.find(
      (t) =>
        t.title.toLowerCase() === wanted && (year === null || t.year === year),
    ) ??
    titles.find((t) => t.title.toLowerCase() === wanted) ??
    titles[0]
  )
}

/**
 * Favorites setter shared by the UI and the AI: takes plain titles, resolves
 * each against TMDB search, and writes `{ id, title, year }[]`. Unresolvable
 * titles are rejected (reported back so the model can self-correct).
 */
export function createSetFavoritesTool(options: {
  name: 'set_favorite_movies' | 'set_favorite_shows'
  medium: TmdbMedium
  path: 'favoriteMovies' | 'favoriteShows'
  search?: SearchTitlesFn
}): OnboardingToolDef {
  const { name, medium, path, search = searchViaServerFn } = options
  const label = medium === 'tv' ? 'TV shows' : 'movies'
  return {
    name,
    description: `Set the user's favorite ${label}, given plain titles (optionally "Title (Year)"). Each title is resolved via TMDB search to a real TMDB id — titles that do not resolve are rejected.`,
    parameters: z.object({
      titles: z.array(z.string().min(1)).min(1).max(MAX_FAVORITES),
    }),
    execute: async (args, ctx) => {
      const titles = args.titles as Array<string>
      const favorites: Array<FavoriteTitle> = []
      const unresolved: Array<string> = []
      for (const raw of titles) {
        const { query, year } = parseTitleQuery(raw)
        const result = await search({ query, medium })
        const match = result.unavailable
          ? undefined
          : pickMatch(result.titles, query, year)
        if (match && !favorites.some((f) => f.id === match.id)) {
          favorites.push({ id: match.id, title: match.title, year: match.year })
        } else if (!match) {
          unresolved.push(raw)
        }
      }
      if (!favorites.length) {
        throw new Error(
          `No titles resolved via TMDB search: ${unresolved.join(', ')}. Use the search_titles tool to find exact titles first.`,
        )
      }
      ctx.setValue(path, favorites)
      return { favorites, unresolved }
    },
  }
}

export const searchTitlesTool = createSearchTitlesTool()

export const setFavoriteMoviesTool = createSetFavoritesTool({
  name: 'set_favorite_movies',
  medium: 'movie',
  path: 'favoriteMovies',
})

export const setFavoriteShowsTool = createSetFavoritesTool({
  name: 'set_favorite_shows',
  medium: 'tv',
  path: 'favoriteShows',
})

export const mediumsSchema = z.enum(['movies', 'tv', 'both'])

const bingeStyleSchema = z.enum(['binge', 'weekly', 'background'])

const servicesSchema = z
  .array(z.string().min(1))
  .min(1, 'Pick at least one service')

/** Flow-level schema — a typing seam: it types `machine.state.values` and `setValue` paths. */
const tasteValuesSchema = z.object({
  mediums: mediumsSchema,
  services: servicesSchema,
  bingeStyle: bingeStyleSchema,
  genres: genresSchema,
  favoriteMovies: favoritesSchema.optional(),
  favoriteShows: favoritesSchema.optional(),
})

const tasteCollectSchema = z
  .object({
    genres: genresSchema,
    favoriteMovies: favoritesSchema.optional(),
    favoriteShows: favoritesSchema.optional(),
  })
  .refine(
    (v) =>
      (v.favoriteMovies?.length ?? 0) > 0 || (v.favoriteShows?.length ?? 0) > 0,
    { message: 'Add at least one favorite movie or show' },
  )

const SERVICES = [
  { value: 'netflix', label: 'Netflix' },
  { value: 'max', label: 'Max' },
  { value: 'disney-plus', label: 'Disney+' },
  { value: 'prime', label: 'Prime' },
  { value: 'apple-tv-plus', label: 'Apple TV+' },
  { value: 'hulu', label: 'Hulu' },
  { value: 'none', label: 'None of these' },
]

/** Taste setup — viewing habits, genres, TMDB favorites, and a taste chat. */
export const tasteSetup = defineOnboarding({
  id: 'demo-taste-setup',
  schema: tasteValuesSchema,
  systemPrompt: {
    append:
      'You help people set up their streaming taste profile: genres, favorite movies and favorite TV shows. When the user names a movie or show, FIRST resolve it with the search_titles tool, then call set_favorite_movies or set_favorite_shows with the resolved titles. Never invent or guess TMDB ids. Genres must come from the TMDB genre list (use set_genres).',
  },
  steps: [
    formStep({
      id: 'viewing-habits',
      namespace: 'taste',
      title: 'How do you watch?',
      description: 'What you watch decides which steps come next.',
      fields: [
        {
          name: 'mediums',
          label: 'What do you watch?',
          inputType: 'select',
          required: true,
          options: [
            { value: 'movies', label: 'Movies' },
            { value: 'tv', label: 'TV shows' },
            { value: 'both', label: 'Both' },
          ],
          schema: mediumsSchema,
          defaultValue: 'both',
        },
        {
          name: 'services',
          label: 'Streaming services',
          component: 'ChecklistField',
          required: true,
          options: SERVICES,
          schema: servicesSchema,
          defaultValue: [],
        },
        {
          name: 'bingeStyle',
          label: 'How do you watch a season?',
          inputType: 'select',
          required: true,
          options: [
            { value: 'binge', label: 'Binge it in a weekend' },
            { value: 'weekly', label: 'Week to week' },
            { value: 'background', label: 'Background while doing things' },
          ],
          schema: bingeStyleSchema,
        },
      ],
    }),
    controlStep({
      id: 'genres',
      namespace: 'taste',
      title: 'Pick your genres',
      description: 'At least three — they filter your first watchlist.',
      control: 'tmdb.genrePicker',
      path: 'genres',
      schema: genresSchema,
    }),
    controlStep({
      id: 'favorite-movies',
      namespace: 'taste',
      title: 'Favorite movies',
      description: 'Search TMDB and pick up to five — or skip for now.',
      control: 'tmdb.titlePicker',
      path: 'favoriteMovies',
      schema: favoritesSchema,
      optional: true,
      when: ({ values }) => values.mediums !== 'tv',
    }),
    controlStep({
      id: 'favorite-shows',
      namespace: 'taste',
      title: 'Favorite shows',
      description: 'Same picker, TV edition — optional.',
      control: 'tmdb.titlePicker',
      path: 'favoriteShows',
      schema: favoritesSchema,
      optional: true,
      when: ({ values }) => values.mediums !== 'movies',
    }),
    conversationStep({
      id: 'taste-chat',
      namespace: 'taste',
      title: 'Tell me about what you love to watch',
      description:
        'Chat to round out your profile — the model searches TMDB and fills in genres and favorites with the same tools the pickers use.',
      collect: tasteCollectSchema,
      tools: [
        'search_titles',
        'set_genres',
        'set_favorite_movies',
        'set_favorite_shows',
        'get_flow_state',
        'set_field',
        'validate',
        'advance_step',
      ],
    }),
  ],
})

/** Account-section values, mirroring the `accountSetup` field schemas. */
const accountValuesSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  email: z.email(),
  password: z.string().min(8),
  timezone: z.string().min(1),
})

/**
 * Combined values schema for the merged flow (F1.3): account + taste, so the
 * merged flow is typed end-to-end like its parents and `completeFlow()`
 * enforces it as the completion gate.
 */
const entertainmentValuesSchema = accountValuesSchema.extend(
  tasteValuesSchema.shape,
)

/**
 * The entertainment-site example: canned account section + taste setup merged
 * into one flow. Typed via the merged `schema` (F1.3). Persistence is owned by
 * the app now (F7.6) — the wizard wires `onSave` / `initialSnapshot` against
 * `sessionStorage` (see `entertainment-wizard.tsx`); passwords and
 * `persist: false` fields are excluded from the snapshot by core.
 */
export const entertainmentDemo = mergeOnboardingFlows(
  'demo-entertainment',
  [accountSetup, tasteSetup],
  { schema: entertainmentValuesSchema },
)
