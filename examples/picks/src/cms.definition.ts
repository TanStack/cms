import { defineCmsDefinition } from '@tanstack/cms-core/definition'
import { picks } from './collection'

export const definition = defineCmsDefinition({
  collections: [picks],
})
