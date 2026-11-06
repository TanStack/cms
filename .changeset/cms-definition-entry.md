---
'@tanstack/cms-core': minor
'@tanstack/cms-ui-react': patch
---

Add the light CMS definition entry, `@tanstack/cms-core/definition`, now the
recommended shape for new apps. `defineCmsDefinition({ collections, admin,
plugins })` holds what routing and build tooling need and imports no React,
server code, or Start, so `vite.config.ts` can import it. Its accessors are
derived from it: `adminBasePath()`, `collections()`, `pluginRoutes()`, and
`routeKeys()`. The entry also exports the pure authoring helpers, the same
functions the root exports: `defineCollection`, `defineBlock`,
`defineFieldType`, `definePlugin`, `seoField`, `assetField`,
`redirectsCollection`, `isSafeRedirectTarget`, and `isBuiltInFieldType`. It
exports the types collections use too, so a `cms.definition.ts` and its
collection modules never need the package root.

`defineCms(definition, runtime)` (and `createCms(definition, runtime)`) extends
a definition with the runtime config: `auth`, `storage`, `ai`, `ops`,
`eventHandlers`, `seed`, and the rest. The runtime config can't repeat
`collections`, `admin`, or `plugins`. It resolves the same config, with the same
plugin merging and name checks, as `defineCms(config)`, which keeps working.

```ts
// src/cms.definition.ts
import { defineCmsDefinition } from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [post, author],
  admin: { basePath: '/admin' },
})

// src/cms.config.ts
export const cms = defineCms(definition, { blockTypes: [], auth, storage })
```

`Register` accepts the definition (`cms: typeof definition`) as well as the full
config, and `RegisteredCollectionName`, `RegisteredDoc`, and
`RegisteredAdminBasePath` infer from it.

The CMS route keys now live in core as `CMS_ROUTE_KEYS` (grouped by `public`,
`admin`, and `api`). `CmsRouteKey` from `@tanstack/cms-ui-react/virtual-routes`
is the same type, re-exported.
