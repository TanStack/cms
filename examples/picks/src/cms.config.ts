import { defineCms } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import { pickDocuments } from './seed'
import { definition } from './cms.definition'
export const cms = defineCms(definition, {
  blockTypes: [],
  seed: { documents: { picks: pickDocuments } },
  auth: createMockAuth({ defaultRole: 'unauthenticated' }),
})
