import { defineCms } from '@tanstack/cms-core'

// Stands in for the real config type, which this in-memory fixture can't import.
interface CmsConfig {
  collections: ReadonlyArray<{ name: string; label: string; fields: [] }>
  blockTypes: []
}

const post: CmsConfig['collections'][string] = {
  name: 'post',
  label: 'Posts',
  fields: [],
}

const collections: CmsConfig['collections'] = {
  post,
  page: { name: 'page', label: 'Pages', fields: [] },
}

function setup(extra: Partial<CmsConfig> = {}) {
  defineCms({ collections, blockTypes: [], ...extra })
}

setup({
  collections: {
    post: { ...post, label: 'Articles' },
  },
})
