import { createElement } from 'react'
import { defineCmsDefinition } from '../../../../packages/core/src/definition'

export const definition = defineCmsDefinition({
  collections: [
    {
      name: 'post',
      label: String(createElement),
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  ],
})
