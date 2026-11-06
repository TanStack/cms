---
title: Authentication & Access Control
id: authentication
order: 2
description: "Plug any auth provider into TanStack CMS with defineCms({ auth }), then control access with built-in and custom roles, collection and field rules, API keys, CSRF origin checks, and rate limits."
keywords:
  - tanstack cms
  - authentication
  - authorization
  - roles
  - permissions
  - CmsAuthConfig
  - CmsSession
  - collection access
  - field access
  - api keys
  - useCmsAuth
  - useCan
  - createMockAuth
  - requirePermission
---

TanStack CMS supports an optional database auth provider through `createDbAuth` and also lets your app keep its auth provider (Better Auth, Clerk, Lucia, an OAuth cookie, or anything else that can read a Web `Request`) and tells the CMS who the current user is through `defineCms({ auth })`. The CMS then maps that user to a **role**, and every operation is checked against the role's **permissions**, the collection's `access` rules, and each field's `access` rules.

The same checks run for every transport: the admin UI (TanStack Start server functions), the versioned HTTP API at `/api/cms/v1`, the MCP server at `/api/mcp`, WebMCP, and the content agent.

## How a Request Is Authenticated

`resolveSession(request)` in `@tanstack/cms-core/server` resolves the session once per request, in this order:

1. **CMS API key.** An `Authorization: Bearer tscms_…` or `x-cms-api-key: tscms_…` header. The key's role and optional collection scope become the session.
2. **Your auth adapter.** `auth.getUser({ request })` from `defineCms({ auth })`.
3. **No adapter configured.** Outside production, a local admin; in production, nobody (see [Secure by Default](#secure-by-default)).

## The Auth Adapter

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import type { CmsAuthConfig } from '@tanstack/cms-core'

const auth: CmsAuthConfig = {
  // Resolve the user from the incoming request. Return null for anonymous visitors.
  getUser: async ({ request }) => {
    const userId = request.headers.get('x-user-id')
    if (!userId) return null
    return { id: userId, name: 'Jane Doe', role: 'editor' }
  },
  // Role for signed-in users whose `role` isn't a CMS role. Omit to give them no CMS access.
  defaultRole: 'viewer',
}

export const cms = defineCms({ collections: [], blockTypes: [], auth })
```

`CmsAuthConfig` (exported from `@tanstack/cms-core`) has three members:

| Member | Description |
| --- | --- |
| `getUser({ request })` | Required. Returns a `CmsUser` (`{ id, name?, email?, role?, isAdmin? }`), a session object (`{ isAuthenticated, isAdmin, user, role? }`), `null`, or a Promise of any of these. |
| `defaultRole` | Optional. Role assigned to authenticated users whose `role` is missing or not a known CMS role. Without it, those users are signed in but have no CMS permissions. |
| `HeaderControl` | Optional component rendered by `<AuthHeaderSlot />` in the public `SiteShell` and the `AdminShell` header, receiving `{ session }`. Use it for a sign-in button, avatar menu, or persona switcher. |

`normalizeSession()` turns whatever `getUser` returns into a `CmsSession`:

- `isAdmin: true` on the user always means the `admin` role.
- Otherwise `role` is used if it is a built-in role or a role you defined in `defineCms({ roles })`.
- Otherwise `defaultRole` applies (if it is a known role), else the role is `null` and the session has no permissions.

The resulting `CmsSession` carries `isAuthenticated`, `isAdmin`, `user`, `role`, `permissions`, an optional `scope` (API keys), and `ai` capability flags for the UI.

`cms.config.ts` is imported by the router on both the client and the server, so `getUser` only ever runs on the server, but anything you import at the top of the file is bundled for the browser. Keep provider SDKs and secrets behind server-only modules or lazy `import()` calls.

## Secure by Default

When `defineCms()` has no `auth`:

- **In development** (`NODE_ENV` is `development`, as under `vite dev`, or `test`), every request is a local admin, so examples and fresh projects work immediately. The server logs this once.
- **Anywhere else**, admin access is disabled: every request is unauthenticated and the server logs a one-time warning. Public pages still render published content. That includes a server started without `NODE_ENV`, so forgetting to set it fails closed.

`dev` overrides the `NODE_ENV` check in either direction:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  // A public demo deployment where everyone is an admin. Never use this for real content.
  dev: true,
})
```

Set `dev: false` to test the production behavior locally.

## Roles and Permissions

Permissions are fine-grained capabilities; roles are named sets of them. Both live in `@tanstack/cms-core` (`PERMISSIONS`, `ROLE_PERMISSIONS`) and are client-safe, so the UI can hide what a user cannot do while the server enforces the same table.

| Permission | Grants |
| --- | --- |
| `content.read` | Admin and API reads, including drafts and pending changes |
| `content.write` | Create and edit documents (staged for review without `content.publish`) |
| `content.publish` | Commit changes live: publish, unpublish, schedule, restore revisions |
| `content.delete` | Delete documents |
| `review.decide` | Approve or reject changes in the review queue |
| `media.upload` | Upload images and edit media metadata |
| `media.delete` | Delete media |
| `agent.use` | AI features: content agent, on-page AI, image generation, MCP, WebMCP |
| `settings.manage` | API keys and other settings |

The built-in roles, from least to most access:

| Permission | `viewer` | `author` | `editor` | `admin` |
| --- | :---: | :---: | :---: | :---: |
| `content.read` | yes | yes | yes | yes |
| `content.write` |  | yes | yes | yes |
| `content.publish` |  |  | yes | yes |
| `content.delete` |  |  | yes | yes |
| `review.decide` |  |  | yes | yes |
| `media.upload` |  | yes | yes | yes |
| `media.delete` |  |  | yes | yes |
| `agent.use` |  | yes | yes | yes |
| `settings.manage` |  |  |  | yes |

An `author` can create and edit, but every save is staged in the [review queue](../agents/review-queue) for an editor to approve. Authors cannot publish or delete.

### Custom Roles

Add roles, or replace the permission set of a built-in role, with `defineCms({ roles })`:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  roles: {
    // A new role: reads everything and decides the review queue, but never edits.
    reviewer: ['content.read', 'review.decide'],
    // Override a built-in: authors here may not use AI features.
    author: ['content.read', 'content.write', 'media.upload'],
  },
})
```

Custom role names are valid wherever a role is accepted: `getUser` results, `defaultRole`, collection and field rules, and API keys.

## Collection Access Rules

`collection.access` narrows what a role may do with one collection. Each action takes either an array of role names or a predicate `({ session, doc }) => boolean`:

```ts validate=type
import { defineCms, defineCollection } from '@tanstack/cms-core'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'ownerId', label: 'Owner', type: 'text' },
  ],
  access: {
    // Only editors and admins may publish or delete posts.
    publish: ['editor', 'admin'],
    delete: ['admin'],
    // Authors may only edit posts they own; everyone else falls back to their role.
    update: ({ session, doc }) =>
      session.role !== 'author' || doc?.ownerId === session.user?.id,
  },
})

export const cms = defineCms({ collections: [post], blockTypes: [] })
```

The actions are `read`, `write`, `create`, `update`, `publish`, and `delete`. `create` and `update` fall back to the `write` rule when they are not set.

An action is allowed only when all of these pass, in order:

1. The session's role holds the matching permission (`read` needs `content.read`; `write`, `create`, and `update` need `content.write`; `publish` needs `content.publish`; `delete` needs `content.delete`).
2. If the session is an API key limited to some collections, this collection is in its scope.
3. The collection's rule for the action, if there is one.

Rules can only take access away. A rule that lists `viewer` under `publish` does not let viewers publish, because they lack `content.publish`.

Function-valued `read` rules are evaluated against each stored document. Collection discovery checks role permissions and API-key scope without invoking that predicate with an absent document; lists filter documents before pagination/counting, and single-document operations enforce the predicate after loading the document. Function rules that depend on `doc` therefore work for ownership filtering as well as direct reads. Field-restricted search uses only readable values; it may scan matching candidates to compute an accurate visible count.

Filtering and sorting on a field with a function-valued `access.read` rule is conservatively forbidden: the database cannot evaluate that predicate before querying, and a predicate that allows an absent document must not enable probes of hidden values. Use a role allow-list for queryable protected fields, or filter on unrestricted fields.

`read` governs admin and API reads (including drafts, the review queue, and revisions). Published documents are still served to anonymous visitors by the public read operations (`get`, `list`, and the older `getPublicDocument` and `listPublishedDocuments`); use field `access.read` to keep data out of public responses.

## Field Access Rules

Any field can declare `access: { read?, write? }` with the same rule shapes:

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'

export const customer = defineCollection({
  name: 'customer',
  label: 'Customers',
  titleField: 'name',
  fields: [
    { name: 'name', label: 'Name', type: 'text' },
    {
      name: 'internalNotes',
      label: 'Internal notes',
      type: 'textarea',
      // Hidden from everyone but editors and admins, in the admin and in API responses.
      access: { read: ['editor', 'admin'] },
    },
    {
      name: 'plan',
      label: 'Plan',
      type: 'select',
      options: ['free', 'pro'],
      // Anyone with content.write can see it; only admins can change it.
      access: { write: ({ session }) => session.isAdmin },
    },
  ],
})
```

- **`read`**: fields the session may not read are removed (redacted) from every response that carries document contents: the admin editor, list columns, revisions, the review queue, public read operations, agent tools, and MCP.
- **`write`**: when a session that fails the rule saves, its value for that field is ignored. On an update the stored value is kept; on a create the field is left out. The save itself still succeeds. A field the session can't `read` is never writable either, so saving a document with a hidden field never blanks it.

Rules apply to `group` and `array` sub-fields too. Field predicates receive `{ session, doc }`, where `doc` is the stored document (the incoming one on create), so a save can't satisfy a rule by changing the values it checks.

The React admin mirrors these rules: it hides fields the session can't read (in the editor and the list's column picker) and shows fields it can't write as disabled, with a short note. `canReadField(field, session, doc)` and `canWriteField(field, session, doc)` from `@tanstack/cms-core` give custom UIs the same checks. The server remains the authority.

## API Keys

API keys let scripts, integrations, and external agents call the CMS without a browser session.

- **Create them** in the admin **Settings** page (`/settings`, requires `settings.manage`), or server-side with `createApiKey({ name, role, collections? })` from `@tanstack/cms-core/server`.
- Each key has a **role** (built-in or custom) and an optional **collection scope**. Requests made with the key act with that role, limited to those collections.
- Keys start with `tscms_`. The full key is shown **once** at creation; only a SHA-256 hash and a short display prefix are stored. Revoke keys from the same page (`revokeApiKey(id)`).
- Send a key as `Authorization: Bearer tscms_…` or `x-cms-api-key: tscms_…`. Keys work with the HTTP API, `@tanstack/cms-client`, `/api/media` uploads, and `/api/mcp`.

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

export const client = createCmsClient({
  baseUrl: 'https://cms.example.com',
  getAuthHeader: () => `Bearer ${process.env.CMS_API_KEY}`,
})
```

```bash
curl -X POST https://cms.example.com/api/cms/v1/ops/listDocumentSummaries \
  -H "Authorization: Bearer $CMS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"collection":"post"}'
```

An unknown or revoked key resolves to an unauthenticated session, and failed attempts count against the `auth` rate limit.

## CSRF Origin Checks

Cookie-authenticated writes must come from your own origin. For every request that is not `GET`, `HEAD`, or `OPTIONS`, the CMS (`assertTrustedOrigin`) checks:

- Requests authenticated by a CMS API key (`Authorization: Bearer tscms_…` or `x-cms-api-key: tscms_…`) or by the shared MCP key are exempt, because browsers never attach those automatically. Any other `Authorization` value doesn't exempt the request, since cookie auth still applies to it.
- If an `Origin` header is present, its host must match the request URL's host or the `Host` header, or the origin must be listed in `security.allowedOrigins`. `X-Forwarded-Host` counts only with `security.trustForwardedHost: true`; enable it behind a proxy that rewrites `Host` and sets that header itself.
- Without an `Origin` header, a `Sec-Fetch-Site` of `cross-site` or `same-site` is rejected.

Rejected requests fail with `FORBIDDEN`. Allow additional origins, such as a separately hosted admin, explicitly:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  security: {
    allowedOrigins: ['https://admin.example.com'],
  },
})
```

`security.disableCsrfCheck: true` turns the check off. It is not recommended.

## Rate Limits

Per-client limits protect the expensive and sensitive endpoints. A client is identified by its API key, then its user id, then its IP (`X-Forwarded-For`, `X-Real-IP`, or `CF-Connecting-IP`). Those headers are only trustworthy when your edge overwrites them; otherwise pass `security.clientIp: (request) => …` to read the address your platform vouches for.

| Bucket | Counts | Default |
| --- | --- | --- |
| `ai` | Operations that require `agent.use` (content agent, on-page AI, AI image generation) | 30 per minute |
| `upload` | Media uploads | 60 per minute |
| `mcp` | `/api/mcp` and WebMCP (`/api/cms`) requests | 300 per minute |
| `auth` | Failed API key and shared MCP key attempts | 20 per minute |
| `transform` | Image transforms (`/api/media/:id?w=…`) not already in the transform cache | 120 per minute |

Over the limit, requests fail with `RATE_LIMITED` (HTTP 429) and a `Retry-After` header. Configure each bucket with `{ limit, windowMs }`, or `false` to disable it:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  security: {
    rateLimits: {
      ai: { limit: 10, windowMs: 60_000 },
      upload: false,
    },
  },
})
```

The default counter is in process memory, so each server instance counts separately. When you run several instances, supply a shared `rateLimitStore` whose `hit(key, windowMs)` records a hit and returns the count in the current window:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import type { RateLimitStore } from '@tanstack/cms-core'

// Any shared counter works; this is the shape of a typical Redis client.
declare const redis: {
  incr: (key: string) => Promise<number>
  pexpire: (key: string, ms: number) => Promise<unknown>
}

const rateLimitStore: RateLimitStore = {
  async hit(key, windowMs) {
    const bucket = `cms:rl:${key}:${Math.floor(Date.now() / windowMs)}`
    const count = await redis.incr(bucket)
    if (count === 1) await redis.pexpire(bucket, windowMs)
    return count
  },
}

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  security: { rateLimitStore },
})
```

## Reading Auth State in React

The CMS root route resolves the session in `beforeLoad` and wraps the app in `<CmsAuthProvider>`. Components read it with hooks from `@tanstack/cms-ui-react`:

- **`useCmsAuth()`** returns the current `CmsSession` (`isAuthenticated`, `isAdmin`, `user`, `role`, `permissions`, `ai`).
- **`useCan(permission)`** checks a permission, such as `useCan('content.publish')`.
- **`useCan(action, collection)`** checks a collection action including that collection's `access` rules, such as `useCan('publish', 'post')`.
- **`useCmsAi()`** returns `{ text, image }`, telling you which AI adapters the server has configured.

```tsx validate=type
import { useCan, useCmsAuth } from '@tanstack/cms-ui-react'

export function PostToolbar() {
  const { isAuthenticated, user, role } = useCmsAuth()
  const canPublish = useCan('publish', 'post')

  if (!isAuthenticated) return <span>Guest</span>
  return (
    <div>
      <span>
        {user?.name} ({role ?? 'no CMS role'})
      </span>
      {canPublish && <button type="button">Publish</button>}
    </div>
  )
}
```

These hooks are for UI gating only. The server enforces the same rules on every request.

## Enforcing Access in Your Own Server Code

`@tanstack/cms-core/server` exports the guards the CMS uses internally:

| Function | Description |
| --- | --- |
| `resolveSession(request?)` | The normalized `CmsSession` for a request (memoized per request) |
| `requirePermission(permission, requestOrSession?)` | Throws `UNAUTHORIZED` or `FORBIDDEN` unless the session holds the permission; returns the session |
| `assertCollectionAccess(session, collection, action, doc?)` | Throws unless the session may perform the action on the collection |
| `requireAuthenticated(requestOrSession?)` | Throws unless signed in |
| `requireAdmin(requestOrSession?)` | Throws unless the role is `admin` |
| `requireEditor(requestOrSession?)` | Throws unless the session holds `content.write` |
| `redactDoc(collection, doc, session)` | Removes fields the session may not read |
| `protectWrite(collection, incoming, existing, session)` | Restores fields the session may not write |
| `accessibleCollections(session, action?)` | Collection names the session may access |
| `createApiKey`, `listApiKeys`, `revokeApiKey` | Manage API keys |

```ts validate=type
import { isCmsError } from '@tanstack/cms-core'
import {
  assertCollectionAccess,
  requirePermission,
} from '@tanstack/cms-core/server'

export async function handleExportRequest(request: Request): Promise<Response> {
  try {
    const session = await requirePermission('content.read', request)
    assertCollectionAccess(session, 'post', 'read')
    return Response.json({ ok: true, exportedBy: session.user?.id })
  } catch (e) {
    if (isCmsError(e)) return Response.json(e.toJSON(), { status: e.status })
    throw e
  }
}
```

Errors use the standard shape `{ error: { code, message, details? } }`.

## Demo Personas with `createMockAuth()`

For demos, examples, and trying out permission boundaries, `createMockAuth()` from `@tanstack/cms-ui-react` is a complete `CmsAuthConfig` backed by a `cms_mock_role` cookie, with a persona switcher dialog in the site and admin headers:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  auth: createMockAuth({ defaultRole: 'author' }),
})
```

The default personas (`DEFAULT_MOCK_PERSONAS`) are:

| Key | Session |
| --- | --- |
| `unauthenticated` | Anonymous visitor |
| `customer` | Signed in with no CMS role; public pages only |
| `viewer` | `viewer` role |
| `author` | `author` role |
| `editor` | `editor` role |
| `admin` | `admin` role |

Options are `defaultRole` (persona used before a cookie is set; default `admin`), `cookieName`, `personas`, and `allowInProduction`. Because anyone can pick any persona, mock auth signs no one in when `NODE_ENV === 'production'` unless you pass `allowInProduction: true`.

## Example: A Real Auth Provider

The adapter only needs to turn a `Request` into a user. With a session cookie issued by your own login flow:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

interface AppUser {
  id: string
  name: string
  email: string
  cmsRole: 'viewer' | 'author' | 'editor' | 'admin' | null
}

// Your app's session lookup (database, KV, signed JWT, ...).
declare function findUserBySessionToken(token: string): Promise<AppUser | null>

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return null
}

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  auth: {
    getUser: async ({ request }) => {
      const token = readCookie(request, 'session')
      if (!token) return null
      const user = await findUserBySessionToken(token)
      if (!user) return null
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.cmsRole ?? undefined,
      }
    },
  },
})
```

With [Better Auth](https://www.better-auth.com/), call its session API with the request headers. Here `./lib/better-auth` is your app's Better Auth instance, and `role` is a field you store on the user:

```ts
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
      }
    },
  },
})
```

Because `cms.config.ts` is also bundled for the browser, import your Better Auth server instance from a module the client bundle can tolerate, or load it lazily with `await import('./lib/better-auth')` inside `getUser`.

## Next Steps

- [Storage & Media](./storage) - Where documents, API keys, and media live
- [Review Queue & Drafts](../agents/review-queue) - How author and agent writes are staged and approved
- [HTTP MCP Server](../mcp/http-mcp-server) - Access rules for external agents
- [Production Deployment](../deployment/production) - Auth, secrets, and multi-instance settings for production

## Optional database auth

`createDbAuth` from `@tanstack/cms-core/server` stores users and scrypt password
hashes in the configured database. It resolves users from signed HttpOnly
session cookies. Your app supplies login, invitation, and initial-owner screens;
TanStack Base (see `app/base/README.md` in the repository) is a working consumer of this provider.

Create users with `createDbUser`; omit the password to receive a single-use
invitation token. Use `acceptInvite` to set the password. `verifyCredentials`
returns a user on success or null for invalid credentials and disabled accounts.
`issueSessionCookie` and `clearSessionCookie` return Set-Cookie header values.
Their optional `secure: false` setting is for explicit local HTTP deployments;
secure cookies remain the default. Read secrets only on the server.

Stored role overrides can change DB-auth roles when `auth.roleMapping` is
`'override'`; the current role is resolved on each request. Disabling an account
blocks its existing cookie. Sessions are signed cookies rather than per-device
database sessions; logout clears the current browser cookie.
