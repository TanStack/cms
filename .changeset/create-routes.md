---
'@tanstack/cms-ui-react': minor
'@tanstack/cms-cli': minor
'@tanstack/cms-core': patch
---

**Breaking:** `createRoutes(definition, spec?)` from
`@tanstack/cms-ui-react/virtual-routes` replaces `cmsVirtualRoutes(options)`,
which is removed. It takes the `defineCmsDefinition` result from
`src/cms.definition.ts`, the only app module `vite.config.ts` imports, and
reads the admin base path and plugin routes from it, so they're no longer
repeated in the Vite config.

The spec names routes by surface. `public`, `admin`, and `api` each take `true`
(every route), `false` (none), a list of route keys (only those), or an object
that drops (`false`) or replaces (a file path) single keys. A surface you leave
out is mounted, so `createRoutes(definition)` mounts everything. `custom`
replaces `children`, and `rootFile` is unchanged. `routesDirectory` and
`generatedDirectory` move to the `tanstackCms()` Vite plugin, which has to
come before `tanstackStart()`. `CreateRoutesSpec` replaces
`CmsVirtualRoutesOptions`, and the route keys (`CmsRouteKey`) are stable public
API. An old option throws with its replacement in the message.

```ts
// before
cmsVirtualRoutes({
  adminBasePath: '/admin',
  include: { public: false },
  routes: { agent: false },
})
// after: admin.basePath is set in defineCmsDefinition()
createRoutes(definition, { public: false, admin: { agent: false } })
```

Migrate with `pnpm codemod create-routes <path-to-your-app>`, run from a
TanStack CMS checkout. It rewrites `vite.config.ts` files and Markdown code
blocks and warns where an `adminBasePath` or `plugins` value has to move into
the definition. `tanstack-cms init` now writes `createRoutes(definition)`.
