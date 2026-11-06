import { defineCms } from '@tanstack/cms-core'
import { definition, page } from './cms.definition'
export { ROUTES } from './cms.definition'

export const cms = defineCms(definition, {
  blockTypes: [],
  seed: { documents: { [page.name]: {} } },
})
