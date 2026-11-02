import {
  controlStep,
  conversationStep,
  defineOnboarding,
  formStep,
} from '@tanstack/onboarding-core'

/** Account setup — credentials / identity. */
export const accountSetup = defineOnboarding({
  id: 'demo-account-setup',
  kind: 'account',
  seed: ({ auth }) => ({
    email: typeof auth?.email === 'string' ? auth.email : undefined,
    firstName: typeof auth?.givenName === 'string' ? auth.givenName : undefined,
  }),
  steps: [
    formStep({
      id: 'profile',
      namespace: 'account',
      fields: [
        { name: 'firstName', label: 'First name' },
        { name: 'lastName', label: 'Last name' },
        { name: 'email', label: 'Email' },
        { name: 'password', label: 'Password' },
      ],
      submit: 'demo.createAccount',
    }),
  ],
})

/** Product setup — can run later, independently of account setup. */
export const productSetup = defineOnboarding({
  id: 'demo-product-setup',
  kind: 'product',
  systemPrompt: {
    append: 'You help users pick sports interests for the demo app.',
  },
  steps: [
    conversationStep({
      id: 'interests',
      namespace: 'interests',
      tools: ['set_interests'],
    }),
    controlStep({
      id: 'favorite-teams',
      namespace: 'interests',
      control: 'sports.teamPicker',
      optional: true,
    }),
  ],
})

/** Example of merging canned sections into one flow. */
export const mergedDemo = defineOnboarding({
  id: 'demo-merged',
  kind: 'custom',
  steps: [...accountSetup.steps, ...productSetup.steps],
})
