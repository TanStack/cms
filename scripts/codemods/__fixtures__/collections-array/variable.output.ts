import { defineCms, defineCollection } from '@tanstack/cms-core'
import type { Collection } from '@tanstack/cms-core'

const post = defineCollection({ name: 'post', label: 'Posts', fields: [] })
const legacy: Collection = { name: 'old', label: 'Legacy', fields: [] }

export const collections: ReadonlyArray<Collection> = [
  post,
  defineCollection({
    name: 'page',
    label: 'Pages',
    fields: [],
  }),
  legacy,
]

export const postLabel = collections.post.label

export const cms = defineCms({
  collections,
  blockTypes: [],
})
