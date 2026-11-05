import { z } from 'zod'
import {
  controlStep,
  conversationStep,
  defineOnboarding,
} from '@tanstack/onboarding-core'
import type { OnboardingToolDef } from '@tanstack/onboarding-core'
import { teamSchema } from '../controls/team-picker'

const interestSchema = z.array(z.string().min(1)).min(1)

/** Instance-scoped app tool — pass via `createOnboardingMachine(flow, { tools })`. */
export const setInterestsTool: OnboardingToolDef = {
  name: 'set_interests',
  description:
    'Set the user interests list (lowercase short phrases, e.g. ["basketball", "hiking"])',
  parameters: z.object({ interests: interestSchema }),
  execute: (args, ctx) => {
    ctx.setValue('interests', args.interests)
    return args
  },
}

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
