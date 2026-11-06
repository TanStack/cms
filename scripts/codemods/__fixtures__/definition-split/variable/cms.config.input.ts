/** The blog's CMS. */
import { defineBlock, defineCms, defineCollection } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import type { Field, SeedStore } from '@tanstack/cms-core'
import { author } from './collections/author'

const blockTypes = [
  defineBlock({ type: 'hero', label: 'Hero', fields: [] }),
]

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

const seed: SeedStore = { documents: {} }

export const cms = defineCms({
  // Mounted under /admin.
  admin: { basePath: '/admin' },
  collections,
  blockTypes,
  seed,
  auth: createMockAuth(),
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
