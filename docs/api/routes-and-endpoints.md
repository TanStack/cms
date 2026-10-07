---
title: Built-In Routes & HTTP Endpoints
id: api-routes-and-endpoints
order: 3
description: "Reference for every UI route and HTTP API endpoint mounted by @tanstack/cms-core/routes."
keywords:
  - tanstack cms
  - routes
  - endpoints
  - "/api/cms"
  - "/api/mcp"
  - "/api/media"
---

When you point `@tanstack/router-plugin` at `@tanstack/cms-core/routes`, TanStack Start mounts 8 UI routes and 3 HTTP API endpoints directly into your application.

```ts
// vite.config.ts
import { createRequire } from 'node:module'
import path from 'node:path'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'

const require = createRequire(import.meta.url)
const cmsRoutesDir = path.dirname(
  require.resolve('@tanstack/cms-core/routes/__root.tsx'),
)

export default {
  plugins: [
    tanstackStart({
      router: { routesDirectory: cmsRoutesDir },
    }),
  ],
}
```

---

## UI Routes

| Route Pattern | File in `@tanstack/cms-core/routes` | Purpose |
| :--- | :--- | :--- |
| `__root` | `__root.tsx` | Injects theme CSS tokens (`themeCss(getTheme())`), loads the current `CmsSession`, wraps the app in `<CmsAuthProvider>`, and renders the top navigation bar, `<WebMcpBadge />`, and `<AuthHeaderSlot />`. |
| `/` | `index.tsx` | Variant-aware home page (`default`, `docs`, or `blog`). Displays published pages and posts along with an architecture overview. |
| `/p/$id` | `p.$id.tsx` | Renders a block-based page document (`pages/<id>`) using `<InteractivePageContent />` with on-page AI editing controls for authenticated editors. |
| `/post/$id` | `post.$id.tsx` | Renders a blog post (`posts/<id>`) using `<InteractivePostContent />` with click-to-edit AI field tools for authenticated editors. |
| `/content` | `content.tsx` | Collection browser listing every collection, published document cards, status pills, and "New document" creation modal. |
| `/edit/$collection/$id` | `edit.$collection.$id.tsx` | Schema-driven document editor with scalar inputs, `<MarkdownEditor />`, block builder, direct "Save" button, and "Stage for review" AI rewrite assistant. |
| `/agent` | `agent.tsx` | Conversational Content Agent UI powered by `agentChat` and `cmsTools('agent')`, displaying tool invocations and staged proposals inline. |
| `/review` | `review.tsx` | Side-by-side field diff viewer for the pending review queue (`Approve` / `Reject` actions gated by `canApprove`) and chronological audit log. |

---

## HTTP API Endpoints

### `GET /api/cms`

Returns the JSON list of `opSchemas` (`Array<{ name, description }>`). Useful for health checks and inspecting registered operations.

```bash
curl http://localhost:3000/api/cms
```

#### Response (`200 OK`)

```json
{
  "ops": [
    {
      "name": "list_collections",
      "description": "List available content collections and their field schemas."
    }
  ]
}
```

---

### `POST /api/cms`

Executes a single CMS operation via `runOp(op, input, actor)`. Used by the browser WebMCP bridge (`navigator.modelContext`) and any custom HTTP scripts.

#### Request Body

```json
{
  "op": "list_documents",
  "input": { "collection": "posts" },
  "actor": "webmcp"
}
```

#### Authentication Rules

- Read operations (`list_collections`, `list_documents`, `get_document`, `list_pending`) are public.
- Staging operations (`propose_create`, `propose_update`) call `requireAuthenticated(request)` and tag the staged item with `${actor}:${session.user.id}`.
- Review operations (`approve_change`, `reject_change`) call `requireAdmin(request)` and tag the audit log with `${actor}:${session.user.id}`.

#### Responses

- `200 OK`: `{ "ok": true, "result": <op output> }`
- `400 Bad Request` / `401 Unauthorized` / `403 Forbidden` / `404 Not Found` / `409 Conflict`:
  ```json
  {
    "ok": false,
    "code": "FORBIDDEN",
    "error": "Admin role required"
  }
  ```

---

### `GET | POST | DELETE /api/mcp`

Streamable HTTP Model Context Protocol (MCP) server endpoint powered by `@tanstack/ai-mcp-server` (`cmsMcp`).

- **`POST /api/mcp`**: Handles JSON-RPC 2.0 MCP requests (`initialize`, `tools/list`, `tools/call`) and streams responses over SSE or JSON.
- **`GET /api/mcp`**: Opens a Server-Sent Events (SSE) stream for server-initiated notifications.
- **`DELETE /api/mcp`**: Terminates an active MCP session (`Mcp-Session-Id`).

#### Authentication Rules

When `POST /api/mcp` receives a `tools/call` request:
- `propose_create` and `propose_update` verify `requireAuthenticated(request)`.
- `approve_change` and `reject_change` verify `requireAdmin(request)`.
- If the check fails, the endpoint returns a standard JSON-RPC 2.0 error response with the appropriate HTTP status (`401` or `403`).

---

### `GET /api/media/$name`

Serves uploaded or AI-generated binary images stored in `.cms-data/media/<name>` with immutable caching headers (`Cache-Control: public, max-age=31536000, immutable`).

```bash
curl -I http://localhost:3000/api/media/7fa92bc18e01f2d3.png
```

#### Responses

- `200 OK`: Binary image body with `Content-Type: image/png` (or `image/jpeg`, `image/webp`, `image/gif`).
- `404 Not Found`: Plain text `Not found` if `<name>` does not exist in `.cms-data/media/`.
