import { defineCmsDefinition } from '../../../../packages/core/src/definition'
import { Hero } from './hero'

export const definition = defineCmsDefinition({
  collections: [
    {
      name: 'page',
      label: String(Hero),
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  ],
})
