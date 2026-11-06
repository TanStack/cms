import { createMockAuth } from '@tanstack/cms-ui-react'
import { defineCmsDefinition } from '../../../../packages/core/src/definition'

export const auth = createMockAuth()

export const definition = defineCmsDefinition({ collections: [] })
