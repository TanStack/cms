import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'issue',
      label: 'Editorial Issues',
      titleField: 'title',
      bodyField: 'body',
      fields: [
        { name: 'title', label: 'Headline', type: 'text', required: true },
        { name: 'authorName', label: 'Author', type: 'text', required: true },
        {
          name: 'accessTier',
          label: 'Access Tier',
          type: 'select',
          options: ['free', 'paid'],
          defaultValue: 'free',
        },
        { name: 'scheduledAt', label: 'Scheduled Publish ISO', type: 'text' },
        {
          name: 'body',
          label: 'Article Body',
          type: 'richtext',
          required: true,
        },
        {
          name: 'emailSent',
          label: 'Newsletter Sent',
          type: 'boolean',
          defaultValue: false,
        },
      ],
    }),
    defineCollection({
      name: 'memberSubscription',
      label: 'Member Subscriptions',
      titleField: 'email',
      fields: [
        {
          name: 'email',
          label: 'Member Email',
          type: 'email',
          required: true,
        },
        {
          name: 'tier',
          label: 'Tier',
          type: 'select',
          options: ['free', 'paid'],
          defaultValue: 'free',
        },
      ],
    }),
  ],
})
