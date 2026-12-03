import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { createMockAuth } from '@tanstack/cms-ui-react'
import { pickDocuments } from './seed'
import { definition } from './cms.definition'
export const cms = defineCms(definition, {
  storage: createPgliteStorage,
  blockTypes: [],
  seed: { documents: { picks: pickDocuments } },
  auth: createMockAuth({ defaultRole: 'unauthenticated' }),
})
