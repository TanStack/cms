/**
 * data-markdown: the "static markdown" rung. `.md` files in `content/posts`
 * are mounted as a read-only `post` collection via `createMarkdownStorage()`.
 */
import { defineCms } from '@tanstack/cms-core'
import { createMarkdownStorage } from '@tanstack/cms-core/storage'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {
  collections: {
    post: { storage: createMarkdownStorage({ dir: 'content/posts' }) },
  },
  blockTypes: [],
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
