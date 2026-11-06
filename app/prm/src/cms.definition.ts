import { defineCmsDefinition } from '@tanstack/cms-core/definition'
import { crmCollections } from './collections'

export const definition = defineCmsDefinition({
  collections: crmCollections,
})
