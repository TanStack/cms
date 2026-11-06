---
title: Routes in a Package
id: routes-in-a-package
order: 1
description: "How @tanstack/cms-ui-react ships a complete TanStack Start route tree inside a package and mounts it in your app with cmsVirtualRoutes() and the tanstackCms() Vite plugin."
keywords:
  - tanstack cms
  - cmsVirtualRoutes
  - virtualRouteConfig
  - virtual-file-routes
  - tanstackCms
  - adminBasePath
  - tanstack start
  - routeTree.gen.ts
---

A TanStack CMS app does not copy admin, public, or API route files into its own `src/routes/`. The routes physically live in `@tanstack/cms-ui-react`, written as ordinary TanStack Router file routes (`createFileRoute()`), and your app mounts them through TanStack Start's `virtualRouteConfig` with `cmsVirtualRoutes()`.

Every app therefore shares one admin UI, review queue, and API surface, upgrades them by bumping a package version, and can still replace or drop any individual route.

## Mounting the CMS Routes

In `vite.config.ts`:

```ts validate=type
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({
      router: {
        virtualRouteConfig: cmsVirtualRoutes(),
      },
    }),
    nitro(),
    viteReact(),
  ],
})
```

- **`tanstackCms()`** (from `@tanstack/cms-ui-react/vite`) keeps the CMS packages (`@tanstack/cms-core`, `@tanstack/cms-api`, `@tanstack/cms-ui-react`, `@tanstack/cms-client`) and `@tanstack/ai*` out of Vite's SSR externals and dependency pre-bundling. The packages ship TanStack Start server functions and route files that your app's Start compiler must transform, so the plugin is required when you consume the published packages. Pass `tanstackCms({ packages: [...] })` to treat additional packages the same way. In SSR it also serves `use-sync-external-store` (which `@tanstack/react-store` and `@tanstack/react-form` import) as ESM on React's own `useSyncExternalStore`. Otherwise, under pnpm, the production server bundle loads a second copy of React, and every server-rendered page fails with "Invalid hook call".
- **`cmsVirtualRoutes()`** (from `@tanstack/cms-ui-react/virtual-routes`) returns a virtual route tree built with `@tanstack/virtual-file-routes`. The router generator turns it into your app's `src/routeTree.gen.ts`, with imports pointing into the package.

Your app's `src/router.tsx` imports `./cms.config` before `./routeTree.gen`, so `defineCms()` has registered the content model before any route loader or server function reads it:

```tsx
import { createRouter } from '@tanstack/react-router'
// Registers collections, blocks, auth, and storage before any route runs.
import './cms.config'
import { routeTree } from './routeTree.gen'

export const getRouter = () =>
  createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
```

## The Route Table

Each route has a stable key you can use to override or remove it.

| Key | Path | Group | Purpose |
| --- | --- | --- | --- |
| `index` | `/` | public | Home page (layout depends on `theme.variant`) |
| `page` | `/p/$id` | public | Page renderer with the on-page editor |
| `post` | `/post/$id` | public | Post renderer with the on-page editor |
| `sitemap` | `/sitemap.xml` | public | Sitemap of published documents from collections with a `path` |
| `robots` | `/robots.txt` | public | `robots.txt` (disallows the admin routes) |
| `notFound` | `/$` | public | Catch-all: follows the redirects collection, else renders a 404 |
| `content` | `/content` | admin | Content list: search, filters, sorting, columns, bulk actions |
| `edit` | `/edit/$collection/$id` | admin | Document editor: drafts, revisions, references, AI editing |
| `agent` | `/agent` | admin | Conversational content agent |
| `review` | `/review` | admin | Review queue and audit trail |
| `settings` | `/settings` | admin | API keys (requires `settings.manage`) |
| `apiWebMcp` | `/api/cms` | api | WebMCP dispatcher (requires `agent.use`) |
| `apiV1` | `/api/cms/v1/$` | api | Versioned HTTP API: catalog, `openapi.json`, `ops/:name` |
| `apiMcp` | `/api/mcp` | api | Streamable HTTP MCP server |
| `apiMedia` | `/api/media` | api | Media upload (`POST`) |
| `apiMediaFile` | `/api/media/$name` | api | Media delivery and image transforms |

The root route (`__root.tsx`) resolves the session in `beforeLoad`, injects the theme CSS, and wraps the app in `<CmsAuthProvider>` with the WebMCP badge. The API routes are thin wrappers over the handlers in `@tanstack/cms-api/http`; see [Routes & HTTP Endpoints](../api/routes-and-endpoints) for request and response details.

## `cmsVirtualRoutes()` Options

| Option | Description |
| --- | --- |
| `adminBasePath` | Mount the admin routes under a prefix, such as `/admin` |
| `routes` | Per-key overrides: a file path to replace a route, or `false` to drop it |
| `include` | Route groups to mount: `{ public?, admin?, api? }`, each defaulting to `true` |
| `children` | Extra virtual route nodes (your own routes or physical subtrees) attached to the root |
| `rootFile` | Your own root route instead of the package's `__root.tsx` |
| `routesDirectory` | Your routes directory, used to resolve relative paths (default `<cwd>/src/routes`) |
| `generatedDirectory` | Where prefixed admin route files are written (see below) |

### Replacing or Removing Routes

Paths in `routes` are relative to your routes directory (or absolute). A replacement file must call `createFileRoute` with the same path as the route it replaces.

```ts validate=type
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

export const virtualRouteConfig = cmsVirtualRoutes({
  routes: {
    // src/routes/my-post.tsx calls createFileRoute('/post/$id')
    post: './my-post.tsx',
    // No /agent route in this app
    agent: false,
  },
})
```

Use `include` to compose a smaller server: `{ public: true, admin: false, api: true }` for a public site whose editors work elsewhere, or mount only the API with `createCmsApiHandler()` from `@tanstack/cms-api/http` in a non-Start server.

### Mounting the Admin Under a Base Path

Set the same prefix in both places: `cmsVirtualRoutes({ adminBasePath })` builds the routes, and `defineCms({ admin: { basePath } })` makes the package's links, redirects, and `robots.txt` use it.

```ts validate=type
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

// vite.config.ts: admin at /admin/content, /admin/edit/$collection/$id, /admin/review, ...
export const virtualRouteConfig = cmsVirtualRoutes({ adminBasePath: '/admin' })
```

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

// src/cms.config.ts
export const cms = defineCms({
  collections: [],
  blockTypes: [],
  admin: { basePath: '/admin' },
})
```

Package components build admin links with `adminPath('/content')` from `@tanstack/cms-core`, which prefixes the configured base path. With the `Register` augmentation (`interface Register { cms: typeof cms }`), `adminPath` is typed with the prefix too, so links stay type-safe against your route tree.

Only the admin group moves; public and API routes keep their paths.

#### Why prefixed admin routes are generated files

The TanStack Router generator rewrites the path literal inside `createFileRoute('...')` of every route file it processes so that it matches the file's position in the tree. Mounting the package's `content.tsx` at `/admin/content` in place would therefore rewrite a file inside `node_modules`.

So when `adminBasePath` is set, `cmsVirtualRoutes()` writes a prefixed copy of each admin route file and mounts the copies instead. Each copy has its `createFileRoute` path set to the prefixed URL, its relative imports pointed back at the package's original modules, and a `// @ts-nocheck` header. By default the copies go into a `.generated/<hash>/` directory inside `@tanstack/cms-ui-react` (the hash is derived from your routes directory and base path), so they resolve the same dependencies as the originals. Set `generatedDirectory` to write them somewhere else. Copies are only rewritten when their content changes.

## Type-Checking Across the Package Boundary

`createFileRoute('/edit/$collection/$id')` gets its path types from the route tree module augmentation, which only exists in a consuming app's generated `routeTree.gen.ts`. For that reason `@tanstack/cms-ui-react` excludes `src/routes` from its own `tsc` run, and the route files are type-checked through the example apps' generated route trees (`pnpm test:types`).

## Next Steps

- [Authentication & Access Control](./authentication) - Who can reach the admin and API routes
- [Routes & HTTP Endpoints](../api/routes-and-endpoints) - Request and response details for every endpoint
- [Storage & Media](./storage) - What the `/api/media` routes serve
