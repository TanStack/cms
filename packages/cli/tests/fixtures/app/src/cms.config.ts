import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  dataDir: process.env.CMS_FIXTURE_DATA_DIR,
  collections: {
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      schemaType: 'BlogPosting',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  },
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
