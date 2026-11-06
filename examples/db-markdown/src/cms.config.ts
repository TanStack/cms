/**
 * data-markdown: the "static markdown" rung. `.md` files in `content/posts`
 * are mounted as a read-only `post` collection via `createMarkdownStorage()`.
 */
import { defineCms, defineCollection } from '@tanstack/cms-core'
import { createMarkdownStorage } from '@tanstack/cms-core/storage'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      bodyField: 'body',
      dateField: 'date',
      schemaType: 'BlogPosting',
      storage: createMarkdownStorage({ dir: 'content/posts' }),
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'date', label: 'Date', type: 'date' },
        { name: 'tags', label: 'Tags', type: 'multiselect' },
        { name: 'body', label: 'Body', type: 'markdown' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
  ],
  blockTypes: [],
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
