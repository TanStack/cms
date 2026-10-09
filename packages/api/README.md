# @tanstack/cms-api

The TanStack CMS API layer: transport-agnostic operations over
[`@tanstack/cms-core`](../core), served three ways.

```bash
pnpm add @tanstack/cms-api @tanstack/cms-core
```

| Import                       | Contents                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| `@tanstack/cms-api`          | `ops` (the UI operation table), media server functions, MCP server, and HTTP handlers  |
| `@tanstack/cms-api/start`    | TanStack Start server functions (`listDocumentSummaries`, `getDocument`, `saveDoc`, …) |
| `@tanstack/cms-api/http`     | `createCmsApiHandler()`, a WinterTC `(Request) => Response` handler for any server     |
| `@tanstack/cms-api/markdown` | `loadMarkdownDir()`: a directory of `.md` files with frontmatter as typed documents    |

## Mount over HTTP

```ts
import { createCmsApiHandler } from '@tanstack/cms-api/http'

const handle = createCmsApiHandler()
// Hono:  app.all('/api/*', (c) => handle(c.req.raw))
// Bun:   Bun.serve({ fetch: handle })
```

Routes:

- `GET /api/cms/v1` lists the operation catalog, and `GET /api/cms/v1/openapi.json` serves an OpenAPI 3.1 document generated from the operation schemas.
- `GET|POST /api/cms/v1/ops/:name` runs an operation (JSON body for POST; `?input=<json>` for GET read ops). This is what [`@tanstack/cms-client`](../client) calls.
- `GET /sitemap.xml` and `GET /robots.txt`; `handleRedirect(request)` follows the redirects collection.
- `GET|POST|DELETE /api/mcp` is the Streamable HTTP MCP server for external agents.
- `POST /api/cms` is the WebMCP dispatcher for in-page agents.
- `POST /api/media` uploads a file (multipart `file`, or a raw image body).
- `GET /api/media/:id` serves media. `?w=`, `?format=webp|avif|auto`, and `?q=` work when `sharp` is installed. Responses carry immutable caching and ETags.

Errors are JSON, shaped `{ error: { code, message, details? } }`, with matching HTTP statuses:
`BAD_REQUEST` 400 (invalid input: `details.issues`), `UNAUTHORIZED` 401, `FORBIDDEN` 403,
`NOT_FOUND` 404, `METHOD_NOT_ALLOWED` 405, `CONFLICT` 409 (stale `expectedRevision`),
`PAYLOAD_TOO_LARGE` 413, `UNSUPPORTED_MEDIA_TYPE` 415, `VALIDATION_FAILED` 422,
`RATE_LIMITED` 429 (with `Retry-After`), `NOT_CONFIGURED` 501, and `INTERNAL` 500.

The `v1` path segment changes only for breaking changes; new operations and
optional input fields are added within a version. Responses carry
`x-cms-api-version`.

Every operation declares the permission it needs (`GET /api/cms/v1` lists them).
Without an `auth` config, requests get a local admin session only in
development; in production they're unauthenticated, so only public operations
(published content) work until you configure auth.

## Markdown files

```ts
import { loadMarkdownDir } from '@tanstack/cms-api/markdown'

const posts = loadMarkdownDir('./content/posts', { schema: postSchema })
// { 'hello-world': { id: 'hello-world', title, date, tags, body } }
```

The file name is the id, frontmatter becomes fields, and the rest of the file
is `body`. Pass an optional Zod `schema` to validate each file. Serve the
result from a Start server function to load it into a TanStack DB collection.

## In TanStack Start

[`@tanstack/cms-ui-react`](../ui-react) mounts these handlers as Start routes
and calls the server functions from `@tanstack/cms-api/start` directly.

## License

MIT
