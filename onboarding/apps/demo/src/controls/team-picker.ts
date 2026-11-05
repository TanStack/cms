import { z } from 'zod'
import type { OnboardingControlDef } from '@tanstack/onboarding-core'

export const TEAMS = [
  { id: 'sea', label: 'Seattle' },
  { id: 'pdx', label: 'Portland' },
  { id: 'oak', label: 'Oakland' },
  { id: 'lac', label: 'Los Angeles' },
] as const

export const teamSchema = z.array(z.string().min(1)).min(1)

/** Instance-scoped control def — pass via `createOnboardingMachine(flow, { controls })`. */
export const teamPickerControl: OnboardingControlDef = {
  id: 'sports.teamPicker',
  schema: teamSchema,
  tool: {
    name: 'set_favorite_teams',
    description: 'Set the user favorite team ids from the allowed list',
    parameters: z.object({ teamIds: teamSchema }),
    execute: (args, ctx) => {
      ctx.setValue('teamIds', args.teamIds)
      return args
    },
  },
}
