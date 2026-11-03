import { z } from 'zod'
import {
  accountFields,
  defineOnboarding,
  formStep,
} from '@tanstack/onboarding-core'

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
