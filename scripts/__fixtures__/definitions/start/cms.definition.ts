import { createServerOnlyFn } from '@tanstack/react-start'
import { defineCmsDefinition } from '../../../../packages/core/src/definition'

export const isAdmin = createServerOnlyFn(() => true)

export const definition = defineCmsDefinition({ collections: [] })
