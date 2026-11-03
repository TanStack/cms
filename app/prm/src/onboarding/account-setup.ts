import { z } from 'zod'
import { defineOnboarding, formStep } from '@tanstack/onboarding-core'

/**
 * PRM first-run owner setup, declared as an onboarding account flow.
 * Submit adapter posts to the existing `/api/prm-auth/setup` endpoint.
 */
export const prmAccountSetup = defineOnboarding({
  id: 'prm-account-setup',
  kind: 'account',
  persistence: 'none',
  steps: [
    formStep({
      id: 'owner',
      namespace: 'account',
      title: 'Set up your PRM.',
      description:
        'Create the owner account for this Personal Relationship Manager. You can invite family or teammates afterwards from Settings.',
      fields: [
        {
          name: 'instanceName',
          label: 'Instance name',
          inputType: 'text',
          required: true,
          defaultValue: 'My PRM',
          schema: z.string().trim().min(1).max(120),
        },
        {
          name: 'name',
          label: 'Your name',
          inputType: 'text',
          required: true,
          defaultValue: '',
          schema: z.string().trim().min(1).max(100),
        },
        {
          name: 'email',
          label: 'Email',
          inputType: 'email',
          required: true,
          defaultValue: '',
          schema: z.email().max(254),
        },
        {
          name: 'password',
          label: 'Password (8+ characters)',
          inputType: 'password',
          required: true,
          defaultValue: '',
          schema: z.string().min(8).max(200),
        },
      ],
      submit: 'prm.createOwner',
      submitLabel: 'Create owner account',
    }),
  ],
})
