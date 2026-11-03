import { z } from 'zod'
import {
  accountFields,
  controlStep,
  conversationStep,
  defineOnboarding,
  formStep,
  mergeOnboardingFlows,
  registerControl,
  registerTool,
} from '@tanstack/onboarding-core'

const interestSchema = z.array(z.string().min(1)).min(1)
const teamSchema = z.array(z.string().min(1)).min(1)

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

registerTool({
  name: 'set_interests',
  description:
    'Set the user interests list (lowercase short phrases, e.g. ["basketball", "hiking"])',
  parameters: z.object({ interests: interestSchema }),
  execute: (args, ctx) => {
    ctx.setValue('interests', args.interests)
    return args
  },
})

export const TEAMS = [
  { id: 'sea', label: 'Seattle' },
  { id: 'pdx', label: 'Portland' },
  { id: 'oak', label: 'Oakland' },
  { id: 'lac', label: 'Los Angeles' },
] as const

/** Account setup — credentials / identity. */
export const accountSetup = defineOnboarding({
  id: 'demo-account-setup',
  kind: 'account',
  persistence: 'none',
  seed: ({ auth }) => ({
    email: typeof auth?.email === 'string' ? auth.email : '',
    firstName: typeof auth?.givenName === 'string' ? auth.givenName : '',
    lastName: typeof auth?.familyName === 'string' ? auth.familyName : '',
  }),
  steps: [
    formStep({
      id: 'profile',
      namespace: 'account',
      title: 'Create your account',
      description: 'Name, email, and password for this demo workspace.',
      fields: [
        ...accountFields({
          schemas: {
            email: z.email(),
            password: z.string().min(8, 'Use at least 8 characters'),
            firstName: z.string().min(1),
            lastName: z.string().min(1),
          },
        }),
        {
          name: 'timezone',
          label: 'Timezone',
          inputType: 'select',
          description: 'Pick a timezone',
          required: true,
          options: [
            { value: 'America/Los_Angeles', label: 'Pacific (Los Angeles)' },
            { value: 'America/Denver', label: 'Mountain (Denver)' },
            { value: 'America/Chicago', label: 'Central (Chicago)' },
            { value: 'America/New_York', label: 'Eastern (New York)' },
            { value: 'UTC', label: 'UTC' },
          ],
          schema: z.string().min(1),
          defaultValue: 'America/Los_Angeles',
        },
      ],
      submit: 'demo.createAccount',
    }),
  ],
})

/** Product setup — can run later, independently of account setup. */
export const productSetup = defineOnboarding({
  id: 'demo-product-setup',
  kind: 'product',
  persistence: 'none',
  systemPrompt: {
    append:
      'You help users pick sports interests and favorite teams for the onboarding demo.',
  },
  steps: [
    conversationStep({
      id: 'interests',
      namespace: 'interests',
      title: 'What are you into?',
      description:
        'Chat to set interests, or type something like “I like basketball and hiking”.',
      collect: z.object({
        interests: interestSchema,
      }),
      tools: ['set_interests', 'set_field'],
    }),
    controlStep({
      id: 'favorite-teams',
      namespace: 'interests',
      title: 'Favorite teams',
      description: 'Pick at least one team — or skip for now.',
      control: 'sports.teamPicker',
      path: 'teamIds',
      schema: teamSchema,
      optional: true,
    }),
  ],
})

/** Example of merging canned sections into one flow. */
export const mergedDemo = mergeOnboardingFlows(
  'demo-merged',
  [accountSetup, productSetup],
  { persistence: 'none' },
)
