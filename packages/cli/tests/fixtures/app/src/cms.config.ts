import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'

export const cms = defineCms({
  storage: createPgliteStorage,
  dataDir: process.env.CMS_FIXTURE_DATA_DIR,
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      schemaType: 'BlogPosting',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  ],
  blockTypes: [],
  seed: {
    documents: {
      post: {
        hello: { title: 'Hello', published: true },
        draft: { title: 'Draft', published: false },
      },
    },
  },
})
