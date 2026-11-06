import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'contentItem',
      label: 'Content Items',
      titleField: 'title',
      bodyField: 'body',
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        {
          name: 'channel',
          label: 'Channel',
          type: 'select',
          options: ['web', 'ios', 'android', 'agent'],
          defaultValue: 'web',
        },
        {
          name: 'priority',
          label: 'Priority',
          type: 'number',
          defaultValue: 1,
        },
        { name: 'body', label: 'Body', type: 'richtext' },
      ],
    }),
  ],
})
