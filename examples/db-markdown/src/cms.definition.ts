import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      bodyField: 'body',
      dateField: 'date',
      schemaType: 'BlogPosting',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'date', label: 'Date', type: 'date' },
        { name: 'tags', label: 'Tags', type: 'multiselect' },
        { name: 'body', label: 'Body', type: 'markdown' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
  ],
})
