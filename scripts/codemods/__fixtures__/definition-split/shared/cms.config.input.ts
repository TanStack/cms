import { defineCms, defineCollection } from '@tanstack/cms-core'

export const ROUTES = { adminBasePath: '/cms-admin' } as const

const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
})

export const cms = defineCms({
  admin: { basePath: ROUTES.adminBasePath },
  collections: [page],
  blockTypes: [],
  seed: { documents: { [page.name]: {} } },
})
