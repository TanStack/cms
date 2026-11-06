import { defineCmsDefinition, defineCollection } from '@tanstack/cms-core/definition'

export const ROUTES = { adminBasePath: '/cms-admin' } as const

export const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
})

export const definition = defineCmsDefinition({
  admin: { basePath: ROUTES.adminBasePath },
  collections: [page],
})
