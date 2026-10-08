---
title: Routes in a Package
id: routes-in-a-package
order: 1
description: "How @tanstack/cms-core ships a complete TanStack Start route tree inside a reusable package using @tanstack/virtual-file-routes."
keywords:
  - tanstack cms
  - virtualRouteConfig
  - virtual-file-routes
  - createFileRoute
  - tanstack start
  - tanstack router
  - routeTree.gen.ts
  - monorepo architecture
---

A key architectural goal of `@tanstack/cms-core` is that **a TanStack Start application can serve a full set of public, admin, and API routes that physically live inside a separate package.**

Because every migrated site (Payload, Starlight, EmDash, WordPress) and the canonical `blog` example share the same admin UI, on-page editor, review queue, and API endpoints, duplicating `src/routes/` across every app would create an immediate maintenance burden.

Instead, route components and loaders use standard TanStack Router `createFileRoute()` calls inside `packages/core/src/routes/`, and consuming apps mount them via TanStack Start's `virtualRouteConfig` with the `cmsVirtualRoutes()` helper.

## 1. Mounting CMS Routes with `cmsVirtualRoutes`

In a consuming app's `vite.config.ts`:

```typescript
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({
      router: {
        virtualRouteConfig: cmsVirtualRoutes(),
      },
    }),
    nitro(),
    viteReact(),
  ],
  ssr: {
    noExternal: [
      '@tanstack/cms-core',
      '@tanstack/ai',
      '@tanstack/ai-anthropic',
      '@tanstack/ai-gemini',
      '@tanstack/ai-mcp',
    ],
  },
  nitro: {},
})
```

### What Happens at Build / Dev Time

1. `cmsVirtualRoutes()` builds a virtual route hierarchy using `@tanstack/virtual-file-routes` (`rootRoute`, `index`, `route`).
2. The TanStack Router generator reads the virtual tree and writes `./src/routeTree.gen.ts` inside the **consuming app**, generating type-safe imports into `@tanstack/cms-core`.
3. The consuming app's default `routesDirectory` is preserved, allowing consumers to add their own custom routes or physical subtrees via `cmsVirtualRoutes({ children: [ physical('/custom', './src/routes/custom') ] })`.

## 2. How Type-Checking Works Across the Boundary

File routes created with `createFileRoute('/edit/$collection/$id')` rely on TanStack Router's module augmentation (`Register { router: ReturnType<typeof getRouter> }`), which is generated inside the **consuming app's** `src/routeTree.gen.ts`.

Because that route-tree augmentation only exists in a consuming app:

- `packages/core/tsconfig.json` excludes `src/routes` from its standalone `tsc --noEmit` check (`"exclude": ["src/routes"]`).
- Each consuming app (`examples/blog`, `examples/payload-after`, etc.) type-checks the full route tree against its generated `src/routeTree.gen.ts` when you run `pnpm test:types`.

## 3. Why `cms.config.ts` Is Imported in `src/router.tsx`

Core routes and server functions never import a hard-coded content model. Instead, they call `getCmsConfig()` lazily when a loader, component, or server function executes.

In the consuming app's `src/router.tsx`, importing `./cms.config` before `./routeTree.gen` guarantees `defineCms()` has registered the app's collections, blocks, seed, theme, and auth before any route loader or server function runs:

```typescript
import { createRouter } from '@tanstack/react-router'
// Side-effect import: registers collections, blockTypes, seed, theme, and auth
import './cms.config'
import { routeTree } from './routeTree.gen'

export const getRouter = () => {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
}
```

## 4. Routes Shipped by `@tanstack/cms-core`

| Route File in `@tanstack/cms-core/src/routes` | URL Path | Purpose |
|---|---|---|
| `__root.tsx` | (root shell) | Loads `getAuthSession()`, injects `themeCss()`, wraps `<Outlet />` in `<CmsAuthProvider>` + `<WebMcpBadge />` |
| `index.tsx` | `/` | Public home page (`DefaultHome`, `BlogHome`, or `DocsHome` based on `theme.variant`) |
| `p.$id.tsx` | `/p/$id` | Public `page` renderer + `InteractivePageContent` on-page editor |
| `post.$id.tsx` | `/post/$id` | Public `post` renderer + `InteractivePostContent` on-page editor |
| `content.tsx` | `/content` | Admin document list grouped by collection (`AdminShell`) |
| `edit.$collection.$id.tsx` | `/edit/$collection/$id` | Admin form editor, block editor, image uploader/AI studio, and `proposeEdit` sidebar |
| `agent.tsx` | `/agent` | Conversational content agent chat UI (`agentChat`) |
| `review.tsx` | `/review` | Human approval queue (`approveChange`, `rejectChange`) and audit log |
| `api.cms.ts` | `/api/cms` | JSON-RPC endpoint for `opSchemas` (`GET` list ops, `POST` execute op) |
| `api.mcp.ts` | `/api/mcp` | Streamable HTTP MCP server endpoint (`GET`, `POST`, `DELETE`) |
| `api.media.$name.ts` | `/api/media/$name` | Binary image responder backed by `.data/uploads/` |

## Next Steps

- [Authentication & Authorization](./authentication) - Configure `defineCms({ auth })` across public and admin routes
- [Routes & HTTP Endpoints](../api/routes-and-endpoints) - Detailed API reference for every route and endpoint
