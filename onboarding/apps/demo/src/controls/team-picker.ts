import { z } from 'zod'
import { registerControl } from '@tanstack/onboarding-core'

export const TEAMS = [
  { id: 'sea', label: 'Seattle' },
  { id: 'pdx', label: 'Portland' },
  { id: 'oak', label: 'Oakland' },
  { id: 'lac', label: 'Los Angeles' },
] as const

export const teamSchema = z.array(z.string().min(1)).min(1)

registerControl({
  id: 'sports.teamPicker',
  schema: teamSchema,
  ui: 'sports.teamPicker',
  tool: {
    name: 'set_favorite_teams',
    description: 'Set the user favorite team ids from the allowed list',
    parameters: z.object({ teamIds: teamSchema }),
    execute: (args, ctx) => {
      ctx.setValue('teamIds', args.teamIds)
      return args
    },
  },
})
