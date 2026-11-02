import { z } from 'zod'
import { defineOnboarding, formStep } from '@tanstack/onboarding-core'

/**
 * Data (base) first-run owner setup as an onboarding account flow.
 * Submit adapter posts to the existing `/api/base-auth/setup` endpoint.
 */
export const baseAccountSetup = defineOnboarding({
  id: 'base-account-setup',
  kind: 'account',
  persistence: 'none',
  steps: [
    formStep({
      id: 'owner',
      namespace: 'account',
      title: 'Set up your owner account',
      description:
        'Create the administrator for this appliance. Your account is stored on this machine.',
      fields: [
        {
          name: 'name',
          label: 'Name',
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
          label: 'Password',
          inputType: 'password',
          required: true,
          defaultValue: '',
          schema: z.string().min(8).max(200),
        },
        {
          name: 'confirmation',
          label: 'Confirm password',
          inputType: 'password',
          required: true,
          defaultValue: '',
          schema: z.string().min(8).max(200),
        },
      ],
      submit: 'base.createOwner',
      submitLabel: 'Create owner account',
    }),
  ],
})
