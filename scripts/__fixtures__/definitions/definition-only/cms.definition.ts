import {
  defineCmsDefinition,
  definePlugin,
} from '../../../../packages/core/src/definition.ts'
import { page, redirect } from './collections.ts'

export const definition = defineCmsDefinition({
  collections: [page, redirect],
  admin: { basePath: '/admin' },
  plugins: [definePlugin({ name: 'empty' })],
})
