// Everything a collection module needs comes from the definition entry
// (`@tanstack/cms-core/definition` in an app), never the package root.
import {
  assetField,
  defineBlock,
  defineCollection,
  redirectsCollection,
  seoField,
} from '../../../../packages/core/src/definition.ts'
import type {
  CollectionAccess,
  InferDoc,
} from '../../../../packages/core/src/definition.ts'

const editorsWrite: CollectionAccess = { update: ['editor', 'admin'] }

export const hero = defineBlock({
  type: 'hero',
  label: 'Hero',
  fields: [{ name: 'heading', label: 'Heading', type: 'text' }],
})

export const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  access: editorsWrite,
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'body', label: 'Body', type: 'blocks' },
    assetField({ name: 'cover', label: 'Cover', kinds: ['image'] }),
    seoField(),
  ],
})

export type PageDoc = InferDoc<typeof page>

export const redirect = redirectsCollection()
