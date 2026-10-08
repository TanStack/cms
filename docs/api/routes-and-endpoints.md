---
title: Built-In Routes & HTTP Endpoints
id: api-routes-and-endpoints
order: 3
description: "Reference for every UI route and HTTP API endpoint mounted by @tanstack/cms-ui-react/routes."
keywords:
  - tanstack cms
  - routes
  - endpoints
  - "/api/cms"
  - "/api/mcp"
  - "/api/media"
---

When you point `@tanstack/router-plugin` at `@tanstack/cms-ui-react/routes`, TanStack Start mounts 8 UI routes and 3 HTTP API endpoints directly into your application.

```ts
// vite.config.ts
import { createRequire } from 'node:module'
import path from 'node:path'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'

const require = createRequire(import.meta.url)
const cmsRoutesDir = path.dirname(
  require.resolve('@tanstack/cms-ui-react/routes/__root.tsx'),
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

| Route Pattern | File in `@tanstack/cms-ui-react/routes` | Purpose |
| :--- | :--- | :--- |
| `__root` | `__root.tsx` | Injects theme CSS tokens (`themeCss(getTheme())`), loads the current `CmsSession`, wraps the app in `<CmsAuthProvider>`, and renders the shell header, `<WebMcpBadge />`, and `<AuthHeaderSlot />`. |
| `/` | `index.tsx` | Variant-aware home page (`default`, `docs`, or `blog`). Displays published pages and posts along with an architecture overview. |
| `/p/$id` | `p.$id.tsx` | Renders a block-based page document using `<InteractivePageContent />`. Supports **slug resolution** (resolving `$id` against either the document `id` or `doc.slug`, with or without a leading `/`, across `page` or custom collections) and **draft isolation** (unpublished drafts return `"Not found or unpublished draft."` for non-admin visitors, while admins can preview and edit them in place). |
| `/post/$id` | `post.$id.tsx` | Renders a blog post using `<InteractivePostContent />`. Supports **slug resolution** (matching `$id` against either the document `id` or `doc.slug` across `post` or custom collections) and **draft isolation** (hiding unpublished drafts from non-admin visitors while allowing admins to preview and edit them on-page). |
| `/content` | `content.tsx` | Admin collection browser featuring live **search** across titles/IDs/slugs, **status filter tabs** (`All`, `Published`, `Draft`, `Scheduled`), **inline `+ New` document creation** with automatic URL-safe ID slugification, locale/revision badges, and thumbnail previews. |
| `/edit/$collection/$id` | `edit.$collection.$id.tsx` | Schema-driven document editor supporting all 13 field types (including `<MarkdownEditor />` for `'markdown'` and `'textarea'`, structured JSON validation for `'json'`, relation pickers, select/multiselect, image upload + Media Library picker + Gemini AI studio, and block palette editor), scheduled publishing (`publishAt`), i18n locale/translation metadata, revision history with one-click restore, inline **`Delete` confirmation**, direct **`Save`**, and AI rewrite proposals. |
| `/agent` | `agent.tsx` | Conversational Content Agent UI powered by `agentChat` and `cmsTools('content-agent')`, displaying tool invocations and staged proposals inline. |
| `/review` | `review.tsx` | Side-by-side field diff viewer for the pending review queue (`Approve`, `Approve & Publish`, and `Reject` actions for `'create'`, `'update'`, and `'delete'` proposals) and chronological audit log. |

---

## HTTP API Endpoints

### `GET /api/cms`

Returns the JSON list of all 12 `opSchemas` (`Array<{ name, description }>`). Useful for health checks and inspecting registered operations.

```bash
curl http://localhost:3000/api/cms
```

#### Response (`200 OK`)

```json
{
  "ops": [
    {
      "name": "list_collections",
      "description": "List the content collections (e.g. page, post) and the fields each one has."
    }
  ]
}
```

---

### `POST /api/cms`

Executes a single CMS operation via `runOp(op.name, parsed.data, 'webmcp')`. Used by the browser WebMCP bridge (`navigator.modelContext`) and custom HTTP clients.

#### Request Body

```json
{
  "op": "list_documents",
  "input": { "collection": "post" }
}
```

#### Authentication Rules

- **Read & search operations** (`list_collections`, `list_documents`, `read_document`, `search_documents`, `list_revisions`, `list_translations`) are public.
- **Mutating operations** (`create_document`, `update_document`, `delete_document`, `unpublish_document`, `restore_revision`, `schedule_document`) enforce `requireAdmin(request)` (`403 Forbidden` if the caller is not an administrator) and stage changes in the review queue with actor `'webmcp'`.

#### Responses

- `200 OK`: `{ "result": <op output> }`
- `400 Bad Request` / `403 Forbidden`:
  ```json
  {
    "error": "Forbidden: administrator access required."
  }
  ```

---

### `GET | POST | DELETE /api/mcp`

Streamable HTTP Model Context Protocol (MCP) server endpoint powered by `cmsMcp` (`@tanstack/ai-mcp-server`).

- **`POST /api/mcp`**: Handles JSON-RPC 2.0 MCP requests (`initialize`, `tools/list`, `tools/call` across all 12 CMS operations).
- **`GET /api/mcp`**: Opens a Server-Sent Events (SSE) stream or returns server metadata.
- **`DELETE /api/mcp`**: Terminates an active MCP session.

#### Authentication Rules

Access to `/api/mcp` is controlled by `defineCms({ mcp })` and the `CMS_MCP_API_KEY` environment variable:

- **Default (unconfigured)**: When neither `mcp.apiKey`, `CMS_MCP_API_KEY`, nor `mcp.requireAuth` is set, `/api/mcp` is open so local development and Claude Desktop / Cursor demos work zero-config.
- **API Key (`mcp.apiKey` or `CMS_MCP_API_KEY`)**: Requests must supply a matching `Authorization: Bearer <key>` header or `x-cms-api-key: <key>` header, or have an active administrator session (`session.isAdmin === true`).
- **Session Auth (`mcp.requireAuth: true`)**: When enabled without a matching API key, requests must resolve to an authenticated administrator session via `resolveSession(request)`.
- Unauthorized requests receive `401 Unauthorized` with `{ "error": "Unauthorized MCP request" }`.

---

### `GET /api/media/$name`

Serves uploaded or AI-generated binary images stored in `<dataDir>/uploads/<name>.<ext>` with immutable caching headers (`Cache-Control: public, max-age=31536000, immutable`).

```bash
curl -I http://localhost:3000/api/media/3f9d2a1b-8c4e-4f1a-9b2d-1e5f6a7b8c9d
```

#### Responses

- `200 OK`: Binary image body with sniffed `Content-Type` (`image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/avif`, or `image/svg+xml`).
- `404 Not Found`: Returned if `<name>` does not exist in `<dataDir>/uploads/`.
