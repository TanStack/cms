import { defineCmsDefinition, defineCollection } from '@tanstack/cms-core/definition'
import type { Field } from '@tanstack/cms-core/definition'
import { author } from './collections/author'

const titleField: Field = { name: 'title', label: 'Title', type: 'text' }

/** Posts and their authors. */
const collections = [
  defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [titleField],
  }),
  author,
]

export const definition = defineCmsDefinition({
  // Mounted under /admin.
  admin: { basePath: '/admin' },
  collections,
})
