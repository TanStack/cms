import { defineCmsDefinition } from '../../../../packages/core/src/definition'
import { canWrite } from './access.server'

export const definition = defineCmsDefinition({
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      access: { update: canWrite },
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  ],
})
