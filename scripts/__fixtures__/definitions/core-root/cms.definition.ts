import { defineCollection } from '@tanstack/cms-core'
import { defineCmsDefinition } from '../../../../packages/core/src/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    }),
  ],
})
