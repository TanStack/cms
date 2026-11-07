import { z } from 'zod'
import type { OnboardingControlDef } from '@tanstack/onboarding-core'

export const genresSchema = z
  .array(z.string().min(1))
  .min(3, 'Pick at least 3 genres')

/**
 * Chip multi-picker over the live TMDB genre list. Instance-scoped control —
 * pass via `createOnboardingMachine(flow, { controls })`; its `set_genres`
 * tool lets the model drive the same picker.
 */
export const genrePickerControl: OnboardingControlDef<Array<string>> = {
  id: 'tmdb.genrePicker',
  schema: genresSchema,
  tool: {
    name: 'set_genres',
    description:
      'Set the genres the user loves, as genre names from the TMDB genre list (e.g. ["Drama", "Science Fiction"]). Pick at least 3.',
    parameters: z.object({ genres: genresSchema }),
    execute: (args, ctx) => {
      ctx.setValue('genres', args.genres)
      return args
    },
  },
}
