import { defineCms } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import { picks } from './collection'
import { pickDocuments } from './seed'
export const cms = defineCms({
  collections: { picks },
  blockTypes: [],
  seed: { documents: { picks: pickDocuments } },
  auth: createMockAuth({ defaultRole: 'unauthenticated' }),
})
