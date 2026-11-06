/** The blog's CMS. */
import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import type { SeedStore } from '@tanstack/cms-core'
import { definition } from './cms.definition'

const blockTypes = [
  defineBlock({ type: 'hero', label: 'Hero', fields: [] }),
]

const seed: SeedStore = { documents: {} }

export const cms = defineCms(definition, {
  blockTypes,
  seed,
  auth: createMockAuth(),
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
