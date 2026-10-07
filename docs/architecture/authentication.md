---
title: Authentication & Authorization
id: authentication
order: 2
description: "Plug Better Auth, Clerk, Google OAuth, or the built-in createMockAuth() persona switcher into @tanstack/cms-core via defineCms({ auth })."
keywords:
  - tanstack cms
  - authentication
  - authorization
  - CmsAuthConfig
  - CmsSession
  - CmsUser
  - useCmsAuth
  - createMockAuth
  - requireAdmin
  - resolveSession
---

`@tanstack/cms-core` provides a pluggable authentication and authorization seam through `defineCms({ auth })`.

You can plug in any session provider that reads an incoming Web `Request` — such as Better Auth, Clerk, Lucia, or custom OAuth cookies — or use the built-in `createMockAuth()` persona switcher for local demos and development.

If you omit `auth` in `defineCms()`, `@tanstack/cms-core` defaults to `DEFAULT_UNCONFIGURED_SESSION` (`{ isAuthenticated: true, isAdmin: true, user: { id: 'admin', name: 'Admin', role: 'admin', isAdmin: true } }`) so unconfigured examples work in admin mode out of the box.

## Session & User Types

```typescript
export interface CmsUser {
  id: string
  name?: string
  email?: string
  role?: string
  isAdmin: boolean
}

export interface CmsSession {
  isAuthenticated: boolean
  isAdmin: boolean
  user: CmsUser | null
}

export interface CmsAuthConfig {
  getUser: (ctx: {
    request: Request
  }) => CmsSession | CmsUser | null | Promise<CmsSession | CmsUser | null>

  HeaderControl?: React.ComponentType<{ session: CmsSession }>
}
```

`getUser({ request })` can return a full `CmsSession`, a `CmsUser` shorthand (normalized by `normalizeSession()` into `{ isAuthenticated: true, isAdmin: Boolean(user.isAdmin), user }`), or `null` (normalized into `UNAUTHENTICATED_SESSION`).

## Plugging In a Real Auth Provider

Pass `auth` to `defineCms()` in `src/cms.config.ts`:

```typescript
import { defineCms } from '@tanstack/cms-core'
import { betterAuth } from './lib/better-auth'

export const cms = defineCms({
  collections,
  blockTypes,
  auth: {
    getUser: async ({ request }) => {
      const session = await betterAuth.api.getSession({
        headers: request.headers,
      })
      if (!session?.user) return null
      return {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        role: session.user.role,
        isAdmin: session.user.role === 'admin',
      }
    },
  },
})
```

You can also supply an optional `HeaderControl` React component on `auth`. Both `SiteShell` (public header) and `AdminShell` (admin header) render `<AuthHeaderSlot />`, which mounts `auth.HeaderControl` with the active `session`.

## Demo Persona Switcher (`createMockAuth`)

For local demos, examples, and testing permission boundaries, `createMockAuth()` provides a cookie-backed auth provider with an interactive modal `<dialog>` switcher in the site header:

```typescript
import { createMockAuth, defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections,
  blockTypes,
  auth: createMockAuth({
    defaultRole: 'admin',
    cookieName: 'cms_mock_role',
  }),
})
```

`createMockAuth()` ships three default personas (`DEFAULT_MOCK_PERSONAS`):

| Persona Key | Badge | `isAuthenticated` | `isAdmin` | Capabilities |
|---|---|---|---|---|
| `'unauthenticated'` | `Guest` | `false` | `false` | Browse published public pages and posts; admin routes, on-page editing, WebMCP, and mutations are blocked |
| `'customer'` | `Customer` (`Alex Rivera`) | `true` | `false` | Signed-in non-admin user; can browse public content, but admin routes and mutations remain blocked |
| `'admin'` | `Admin` (`Jane Doe`) | `true` | `true` | Full access to `/content`, `/edit/...`, `/agent`, `/review`, on-page visual/AI editing, image generation, and WebMCP |

Selecting a persona sets the `cms_mock_role` cookie, updates `CmsAuthContext` immediately, and calls `router.invalidate()` so route loaders re-run with the new session.

## Reading Auth State on the Client (`useCmsAuth`)

Root route `__root.tsx` loads the session via `getAuthSession()` on SSR/navigation and wraps the app in `<CmsAuthProvider initialSession={session}>`.

Any component can read the current session with `useCmsAuth()`:

```tsx
import { useCmsAuth } from '@tanstack/cms-core'

export function AdminBadge() {
  const { isAuthenticated, isAdmin, user } = useCmsAuth()

  if (!isAuthenticated) return <span>Guest</span>
  return (
    <span>
      {user?.name} ({isAdmin ? 'Admin' : 'Member'})
    </span>
  )
}
```

## Enforcing Authorization on the Server

`@tanstack/cms-core/server` exports five server-side session and access helpers (`packages/core/src/server/auth.ts`):

- **`resolveSession(request?)`** — Calls `auth.getUser({ request })` (using TanStack Start's `getRequest()` if `request` is omitted) and returns a normalized `Promise<CmsSession>`.
- **`requireAuthenticated(request?)`** — Resolves the session and throws `Error('Unauthorized: authentication required.')` if `!session.isAuthenticated`.
- **`requireAdmin(request?)`** — Resolves the session and throws `Error('Forbidden: administrator access required.')` if `!session.isAdmin`.
- **`requireEditor(request?)`** — Resolves the session and allows administrators (`session.isAdmin`) or users whose `session.user?.role` is `'editor'` or `'author'`, throwing `Error('Forbidden: editor or administrator access required.')` otherwise.
- **`verifyMcpAccess(request)`** — Verifies whether an incoming HTTP MCP request is authorized based on `defineCms({ mcp: { apiKey, requireAuth } })` or `process.env.CMS_MCP_API_KEY`. Accepts a matching `Authorization: Bearer <key>` or `x-cms-api-key: <key>` header, or an authenticated admin session when `requireAuth: true`, returning `Promise<{ allowed: boolean; reason?: string }>`.

Every mutating or AI-invoking server function in `@tanstack/cms-core/server` enforces `await requireAdmin()`:

- `saveDoc`, `createDoc`, `deleteDoc`, `restoreDocRevision`, `proposeEdit`
- `approveChange`, `rejectChange`
- `agentChat`
- `editPageBlocks`, `editBlockWithAi`, `editFieldWithAi`, `savePageBlocks`
- `uploadImage`, `aiImage`, `deleteUploadedMedia`
- `POST /api/cms` (when `op` is `'create_document'`, `'update_document'`, `'delete_document'`, `'unpublish_document'`, `'restore_revision'`, or `'schedule_document'`)

Additionally, `AdminShell` checks `isAdmin` on `/content`, `/edit/$collection/$id`, `/agent`, and `/review` and renders an **Administrator access required** screen when a guest or non-admin customer visits an admin URL.

### Draft Isolation on Public Routes

Unpublished drafts (`published: false`) are automatically isolated from unauthenticated visitors and non-admin customers across all public routes:

- **`listPublicDocs()`** — Server function used by public loaders (`/` and navigation shells). Returns all documents when `session.isAdmin` is `true`, but filters out any document where `!doc.published` for guests and non-admin users.
- **`/p/$id` and `/post/$id`** — Public page and post routes resolve documents by ID or `slug` and check `doc.published`. If a document is an unpublished draft and the current visitor is not an administrator (`!isAdmin`), the route hides the draft content and renders a not-found state instead of leaking unpublished copy.

## Next Steps

- [Storage & Persistence](./storage) - See how documents, staged writes, and audit logs are stored
- [@tanstack/cms-core API](../api/cms-core) - Full reference for auth types and helpers
