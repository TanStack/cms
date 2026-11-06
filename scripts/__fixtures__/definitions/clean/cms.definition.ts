// Apps import `@tanstack/cms-core/definition`; the fixture reaches the same
// module by path because the repo root doesn't depend on the package.
import { defineCmsDefinition } from '../../../../packages/core/src/definition'
import { post } from './collections'

export const definition = defineCmsDefinition({
  collections: [post],
  admin: { basePath: '/admin' },
  plugins: [
    {
      name: 'analytics',
      adminRoutes: [{ type: 'route', path: '/analytics', file: 'a.tsx' }],
    },
  ],
})
