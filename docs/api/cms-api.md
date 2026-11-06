---
title: "@tanstack/cms-api"
id: api-cms-api
order: 4
description: "API reference for @tanstack/cms-api: the operation registry, invokeOp, TanStack Start server functions, the mountable HTTP handler, the MCP server, AI adapter helpers, the OpenAPI builder, and the markdown file loader."
keywords:
  - tanstack cms
  - api reference
  - "@tanstack/cms-api"
  - invokeOp
  - createCmsApiHandler
  - server functions
  - openapi
  - mcp server
  - hono
---

`@tanstack/cms-api` defines every CMS operation once and serves it over several transports: TanStack Start server functions, a plain HTTP handler, MCP, and WebMCP. It sits on top of [`@tanstack/cms-core/server`](./cms-core-server) and is server-only.

```bash
pnpm add @tanstack/cms-api @tanstack/cms-core
```

| Import | Contents |
| --- | --- |
| `@tanstack/cms-api` | `ops`, `allOps`, `findOp`, `invokeOp`, `invokeAnyOp`, `requestAccessContext`, operation types, media server functions, `cmsMcp`, AI helpers, the HTTP handlers, and the OpenAPI builder. |
| [`@tanstack/cms-api/start`](#tanstackcms-apistart) | One TanStack Start server function per operation, `callOp`, `getCmsAccessContext`, plus the media server functions. |
| [`@tanstack/cms-api/http`](#tanstackcms-apihttp) | `createCmsApiHandler()`, the individual `handle*` functions, and `requestIdFor`, with no TanStack Start dependency. |
| [`@tanstack/cms-api/markdown`](#tanstackcms-apimarkdown) | `loadMarkdownDir()` and the frontmatter parser, for markdown files as a data source. No TanStack Start dependency. |

Optional peer dependencies. Each one is needed only for the features listed, and is loaded the first time one of those features runs:

| Package | Needed for |
| --- | --- |
| `@tanstack/react-start` | `@tanstack/cms-api/start`. The root entry and `/http` don't import Start, so Hono, Next.js, and other servers don't need it. |
| `@tanstack/ai` | AI operations and the content agent. |
| `@tanstack/ai-mcp` | The `/api/mcp` server. |

Without one of these, the operations that need it fail with `NOT_CONFIGURED` and a message naming the package to install.

---

## Operations

### `ops`, `allOps()`, and `findOp(name)`

```ts
const ops: Record<CmsOpName, CmsOperation>
function allOps(): Record<string, ResolvedOp>
function findOp(name: string): ResolvedOp | undefined

interface CmsOperation<TInput = unknown, TOutput = unknown> {
  method: 'GET' | 'POST' // GET ops accept query params over HTTP, POST ops a JSON body
  access: OpAccess // 'public' | Permission
  description: string
  input: z.ZodType<TInput>
  output?: z.ZodType // describes the result in OpenAPI; not checked at runtime
  run: (input: TInput, ctx: CmsOpContext) => Promise<TOutput>
}

interface ResolvedOp<TInput = unknown, TOutput = unknown> extends CmsOperation<TInput, TOutput> {
  name: string
  source: 'builtin' | 'agent' | 'app'
  agent?: { kind: 'read' | 'write' }
}
```

`ops` is the static map of built-in operations; `allOps()` returns the complete operation registry combining `ops`, the agent tool schemas (`opSchemas`), and any app/plugin operations registered via `defineCms({ ops })`. `findOp(name)` looks up a single operation across all three sources. Every transport (`createCmsApiHandler`, `buildOpenApiDocument`, `callOp`) reads `allOps()`. The full built-in list, with access levels and inputs, is in [Routes & HTTP Endpoints](./routes-and-endpoints#operations).

### `invokeOp(name, input, ctx?)` and `invokeAnyOp(name, input, ctx?)`

```ts
function invokeOp<N extends CmsOpName>(
  name: N,
  input: z.output<(typeof ops)[N]['input']>,
  ctx?: CmsContext, // { request?: Request; actor?: string; access?: AccessContext }
): Promise<OpOutput<N>>

function invokeAnyOp(
  name: string,
  input: unknown,
  ctx?: CmsContext,
): Promise<unknown>
```

Runs an operation the way every transport does:

1. rejects cross-site requests that rely on cookies (`assertTrustedOrigin`),
2. takes the caller's access context from `ctx.access`, or builds it from `ctx.request` with `requestAccessContext`,
3. enforces the operation's `access` (and the `ai` rate limit for `agent.use` operations),
4. runs it with that context (`CmsOpContext.access`), so the operation and nested agent tools read as the same caller.

`invokeOp` is typed to the built-in `ops` table (`input` must already match the operation's schema; parse it with `ops[name].input` first when it comes from outside). `invokeAnyOp` looks up `name` in `allOps()` (built-in ops, agent tools, and app-defined `defineOp()` operations), validates `input` against the op's Zod schema, and runs it.

```ts validate=type
import { invokeOp, ops } from '@tanstack/cms-api'

export async function publishedPosts(request: Request) {
  const input = ops.list.input.parse({ collection: 'post', limit: 10, populate: false })
  const { items, total } = await invokeOp('list', input, { request })
  return { posts: items.map((i) => ({ id: i.id, title: String(i.doc.title ?? '') })), total }
}
```

### `requestAccessContext(request?, options?)`

```ts
function requestAccessContext(request?: Request, options?: { mode?: ReadMode; defaultMode?: ReadMode }): Promise<AccessContext>
const READ_MODE_HEADER = 'x-cms-read-mode'
```

Builds the access context for one request: `accessContext({ session: await resolveSession(request), mode })` from [`@tanstack/cms-core/server`](./cms-core-server#access-contexts). `mode` is `options.mode`, else the `x-cms-read-mode` header, else `options.defaultMode` (`edit`). Every HTTP handler builds its context this way. Use it in hosts other than TanStack Start, and pass the result as `ctx.access` or to `cmsAs`. An `edit` request context is the widest the caller may read. The public read operations (`get`, `list`, and the older `getPublicDocument` and `listPublishedDocuments`) serve drafts only to callers who may read them, and a `live` header narrows them to published documents.

`agentActorName(surface, session?)` names the agent actor for a surface (`mcp`, `webmcp`, `content-agent`). It appends the session's `x-cms-agent` name, as in `mcp:claude`.

### `resolveAuthSession(request?)`

```ts
function resolveAuthSession(request?: Request): Promise<CmsSession & { ai: CmsAiCapabilityFlags }>
```

The caller's session plus the available AI features. This is the `getAuthSession` operation.

### Types

| Type | Description |
| --- | --- |
| `CmsOpName` | Union of built-in operation names. |
| `OpInput<N>` | Input accepted by operation `N` (before defaults are applied). |
| `OpOutput<N>` | Result of operation `N`. |
| `CmsOperation<TInput, TOutput>` | A built-in operation definition. |
| `ResolvedOp<TInput, TOutput>` | Any resolved operation from `allOps()` (`source: 'builtin' \| 'agent' \| 'app'`). |
| `OpAccess` | `'public' \| Permission`. |
| `CmsContext` | `{ request?: Request; actor?: string; access?: AccessContext }`, the transport context. |
| `CmsOpContext` | `CmsContext & { session: CmsSession; actor: string; access: AccessContext }`, what `run` receives. Read through `access` (`cmsAs`, `getAs`, `listAs`, `assertReadable`). |
| `MediaItem` | Re-exported from `@tanstack/cms-core/server`. |

---

## `@tanstack/cms-api/start`

One `createServerFn` per operation, with the same name, validating input with the operation's schema and running it through `invokeOp` with the current request's access context (`requestAccessContext(getRequest())`). Plus `callOp({ data: { name, input } })` to run any operation in `allOps()` (including agent tools and app-defined `defineOp()` operations). They run in-process: no HTTP hop. `@tanstack/cms-ui-react` uses them for everything.

Call them with `{ data }`:

```tsx
import { createFileRoute } from '@tanstack/react-router'
import { list } from '@tanstack/cms-api/start'

export const Route = createFileRoute('/blog')({
  loader: () => list({ data: { collection: 'post', limit: 20, populate: false } }),
  component: Blog,
})

function Blog() {
  const { items } = Route.useLoaderData()
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>{String(item.doc.title ?? item.id)}</li>
      ))}
    </ul>
  )
}
```

`getAuthSession()`, `reviewSnapshot()`, and `listApiKeys()` take an empty input and can be called with no arguments.

| Server function | Method | Access |
| --- | --- | --- |
| `getAuthSession` | GET | public |
| `listDocumentSummaries` | GET | `content.read` |
| `getDocument` | GET | `content.read` |
| `get` | GET | public |
| `list` | GET | public |
| `getPublicDocument` | GET | public |
| `listPublishedDocuments` | GET | public |
| `resolveRedirect` | GET | public |
| `getDocEditorMeta` | GET | `content.read` |
| `restoreDocRevision` | POST | `content.publish` |
| `saveDoc` | POST | `content.write` |
| `createDoc` | POST | `content.write` |
| `discardDraft` | POST | `content.write` |
| `deleteDoc` | POST | `content.delete` |
| `bulkDocuments` | POST | `content.write` |
| `reviewSnapshot` | GET | `content.read` |
| `approveChange` | POST | `review.decide` |
| `rejectChange` | POST | `review.decide` |
| `actOnChange` | POST | `content.read` |
| `proposeEdit` | POST | `agent.use` |
| `agentChat` | POST | `agent.use` |
| `editPageBlocks` | POST | `agent.use` |
| `editBlockWithAi` | POST | `agent.use` |
| `editFieldWithAi` | POST | `agent.use` |
| `savePageBlocks` | POST | `content.write` |
| `listApiKeys` | GET | `settings.manage` |
| `createApiKey` | POST | `settings.manage` |
| `revokeApiKey` | POST | `settings.manage` |
| `callOp` | POST | per op (`{ name, input? }`) |

Inputs and results match the [operations table](./routes-and-endpoints#operations). `/start` also re-exports the media server functions below and the operation types.

### `getCmsAccessContext(options?)`

```ts
function getCmsAccessContext(options?: { mode?: ReadMode }): Promise<AccessContext> // server-only
```

The current Start request's access context, for your own server functions: `cmsAs(cms, await getCmsAccessContext())`. It reads as the request's session, in `options.mode`, else the `x-cms-read-mode` header, else `live` (published only). Pass `{ mode: 'edit' }` to show signed-in editors the drafts they may read. See [Building Pages](../schema/building-pages#2-your-own-server-function-over-the-store).

### Media server functions

Exported from both `@tanstack/cms-api` and `@tanstack/cms-api/start`.

| Server function | Method | Input | Result | Access |
| --- | --- | --- | --- | --- |
| `uploadImage` | POST | `{ dataUrl, filename?, alt? }` | `{ url, item }` | `media.upload`, `upload` rate limit |
| `aiImage` | POST | `{ instruction, src? }` (generate, or edit `src`) | `{ url, item }` | `media.upload` and `agent.use`, `ai` rate limit |
| `listUploadedMedia` | GET | `{ limit?, offset? }` (optional) | `{ items, total }` | `content.read` |
| `getUploadedMedia` | GET | `{ urlOrId }` | `MediaItem \| null` | `content.read` |
| `getMediaUsage` | GET | `{ urlOrId }` | `[{ collection, id }]` | `content.read` |
| `updateUploadedMedia` | POST | `{ urlOrId, alt?, filename? }` | `MediaItem` | `media.upload` |
| `deleteUploadedMedia` | POST | `{ urlOrId, force? }` | `{ ok }`; `CONFLICT` while used unless `force` | `media.delete` |

---

## `@tanstack/cms-api/http`

Framework-agnostic handlers built on Web `Request` and `Response`. They implement the endpoints described in [Routes & HTTP Endpoints](./routes-and-endpoints).

### `createCmsApiHandler(options?)`

```ts
function createCmsApiHandler(options?: CmsApiHandlerOptions): (request: Request) => Promise<Response>

interface CmsApiHandlerOptions {
  prefix?: string // stripped from the path before routing; default ''
  config?: CmsConfig // optional config to register before handling requests
}
```

One handler for every endpoint: `/api/cms/v1/*`, `/api/cms`, `/api/mcp`, `/api/media`, `/api/media/:name`, `/sitemap.xml`, and `/robots.txt`. Anything else gets a `404` JSON error. Use `prefix` when the whole API lives under a path, for example `prefix: '/cms'` to serve `/cms/api/cms/v1/…` (point `createCmsClient({ baseUrl })` at `https://example.com/cms`).

The app's `cms.config.ts` must be imported before the first request (or passed as `options.config`) so `defineCms()` has registered the config.

```ts validate=type
import { createCmsApiHandler } from '@tanstack/cms-api/http'

const handle = createCmsApiHandler()

export default {
  fetch: (request: Request) => handle(request),
}
```

### Mounting on other servers

**Hono** passes the Web request through:

```ts
import { Hono } from 'hono'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import './cms.config'

const cms = createCmsApiHandler()
const app = new Hono()
app.all('/api/*', (c) => cms(c.req.raw))
app.get('/sitemap.xml', (c) => cms(c.req.raw))
app.get('/robots.txt', (c) => cms(c.req.raw))

export default app
```

**Nitro / h3** routes get the Web request from the event:

```ts
// server/routes/api/[...path].ts
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import '../../../src/cms.config'

const cms = createCmsApiHandler()

export default defineEventHandler((event) => cms(toWebRequest(event)))
```

**Express** and other Node `IncomingMessage` servers need a Request/Response bridge; any WinterTC adapter works, or convert by hand:

```ts
import express from 'express'
import { Readable } from 'node:stream'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import './cms.config'

const cms = createCmsApiHandler()
const app = express()

app.all(['/api/*', '/sitemap.xml', '/robots.txt'], async (req, res) => {
  const request = new Request(new URL(req.originalUrl, `${req.protocol}://${req.get('host')}`), {
    method: req.method,
    headers: req.headers as Record<string, string>,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as ReadableStream),
    duplex: 'half',
  } as RequestInit)
  const response = await cms(request)
  res.status(response.status)
  response.headers.forEach((value, key) => res.setHeader(key, value))
  res.end(Buffer.from(await response.arrayBuffer()))
})
```

Don't put a body parser in front of these routes; the handler reads the raw body itself.

### Individual handlers

Use these to mount endpoints one by one (the TanStack Start route files do).

| Function | Endpoint |
| --- | --- |
| `handleOpApi(request, name)` | `GET` / `POST /api/cms/v1/ops/:name` |
| `handleHealthApi(request?)` | `GET /api/cms/v1/health` |
| `handleEventsApi(request)` | `GET /api/cms/v1/events[?collection=…]` (SSE stream) |
| `handleCmsApi(request)` | `GET` / `POST /api/cms` (WebMCP) |
| `handleMcpApi(request)` | `/api/mcp` (MCP, Streamable HTTP) |
| `handleMediaUploadApi(request)` | `POST /api/media` |
| `handleMediaApi(request, name)` | `GET` / `HEAD /api/media/:name` |
| `handleSitemapApi(request)` | `GET /sitemap.xml` |
| `handleRobotsApi(request)` | `GET /robots.txt` (synchronous) |
| `handleRedirect(request)` | Any `GET` / `HEAD`: a `301`/`302` response when the path is in the redirects collection, else `null`. |
| `requestIdFor(request)` | Returns the sanitized incoming `x-request-id` header or generates a fresh UUID. |

```ts validate=type
import { createCmsApiHandler, handleRedirect } from '@tanstack/cms-api/http'

const cms = createCmsApiHandler()

export async function fetchHandler(request: Request): Promise<Response> {
  const redirect = await handleRedirect(request)
  if (redirect) return redirect
  const { pathname } = new URL(request.url)
  if (pathname.startsWith('/api/') || pathname === '/sitemap.xml' || pathname === '/robots.txt') {
    return cms(request)
  }
  return new Response('Not found', { status: 404 })
}
```

---

## `@tanstack/cms-api/markdown`

Reads a directory of markdown files with frontmatter into documents. It's the file-based source in [Data Layer with TanStack DB](../architecture/data-layer): serve the result from a server function and load it into a TanStack DB collection. It reads from disk with `node:fs`, so call it on the server only.

### `loadMarkdownDir(dir, options?)`

```ts
function loadMarkdownDir(dir: string, options?: LoadMarkdownOptions): Record<string, MarkdownDoc>

interface LoadMarkdownOptions {
  schema?: z.ZodType<Record<string, unknown>> // validate each document; an invalid file throws with its path
  recursive?: boolean // include subdirectories; ids become 'sub/dir/name'. Default false
}

interface MarkdownDoc {
  id: string // file name without .md
  body: string // markdown below the frontmatter, trimmed
  [field: string]: unknown // frontmatter fields
}
```

Returns an id-keyed map, or `{}` when `dir` doesn't exist. Only `.md` files are read. With a `schema`, each document's fields are the schema's parsed output, so defaults apply and a plain `z.object` drops unknown keys, plus `id` and `body`.

```ts validate=type
import { z } from 'zod'
import { loadMarkdownDir } from '@tanstack/cms-api/markdown'

const post = z.object({
  title: z.string(),
  date: z.string(),
  tags: z.array(z.string()).default([]),
  published: z.boolean().default(false),
})

const posts = Object.values(loadMarkdownDir('./content/posts', { schema: post }))
console.log(posts.filter((p) => p.published).length)
```

### `parseFrontmatter(text)` and `parseMarkdownFile(id, text)`

```ts
function parseFrontmatter(text: string): { data: Record<string, unknown>; body: string }
function parseMarkdownFile(id: string, text: string): MarkdownDoc
```

The frontmatter parser handles a YAML subset, one `key: value` per line: strings (quoted or bare), numbers, `true` / `false`, `null` / `~` / empty, and inline arrays such as `[a, b, 3]`. Dates stay strings. Lines starting with `#` are comments. Nested maps and multi-line values aren't supported; use a `json` field in the CMS, or a full YAML parser, for those.

---

## MCP

### `cmsMcp`

```ts
const cmsMcp: ReturnType<typeof createMCPServer> // from @tanstack/ai-mcp/server
```

The CMS as an MCP server named `tanstack-cms`, exposing the agent tools (`cmsTools('mcp')`). `handleMcpApi` authorizes the request with `verifyMcpAccess` and then runs `cmsMcp.fetch(request, access)` with the caller's agent context (`accessContext({ session, agent: agentActorName('mcp', session), mode: 'edit' })`). The tools are listed for that context, and every tool call reads and writes as it. Mount `handleMcpApi`, not `cmsMcp` directly, so access checks and rate limits apply. See [HTTP MCP Server](../mcp/http-mcp-server).

---

## AI

AI features use the adapters from `defineCms({ ai: { textAdapter, imageAdapter } })`. There is no built-in provider: without an adapter the AI operations fail with `NOT_CONFIGURED` and the admin hides AI controls.

```ts
function resolveTextAdapter(): Promise<AnyTextAdapter | null>
function resolveImageAdapter(): Promise<AnyImageAdapter | null>
function aiCapabilities(): Promise<CmsAiCapabilityFlags>

interface CmsAiCapabilityFlags {
  text: boolean
  image: boolean
}
```

The adapter factories run on every call, so they can read environment variables lazily. A factory that throws is logged and treated as "not configured".

```ts validate=type
import { chat, maxIterations } from '@tanstack/ai'
import { cmsTools } from '@tanstack/cms-core/server'
import { resolveTextAdapter } from '@tanstack/cms-api'

export async function runAgent(prompt: string) {
  const adapter = await resolveTextAdapter()
  if (!adapter) throw new Error('No AI adapter configured')
  return chat({
    adapter,
    tools: await cmsTools('my-agent'),
    agentLoopStrategy: maxIterations(10),
    messages: [{ role: 'user', content: prompt }],
    stream: false,
  })
}
```

---

## OpenAPI

### `buildOpenApiDocument(options?)`

```ts
function buildOpenApiDocument(options?: OpenApiOptions): Record<string, unknown>

interface OpenApiOptions {
  title?: string
  version?: string // info.version
  serverUrl?: string // e.g. 'https://cms.example.com'
}

const CMS_API_VERSION: 'v1'
const CMS_API_BASE: '/api/cms/v1'
```

Builds the OpenAPI 3.1 document served at `GET /api/cms/v1/openapi.json`: one path per operation (`POST`, plus `GET` for read operations with operation id `<name>Get`), input schemas from the Zod schemas, the error envelope, `x-cms-access` on each operation, and the bearer, `x-cms-api-key`, and cookie security schemes. Generate it at build time to feed a client generator:

```ts validate=type
import { writeFile } from 'node:fs/promises'
import { buildOpenApiDocument } from '@tanstack/cms-api'

const doc = buildOpenApiDocument({ title: 'Acme CMS', serverUrl: 'https://cms.acme.dev' })
await writeFile('openapi.json', JSON.stringify(doc, null, 2))
```

The `v1` path segment changes only for breaking changes; new operations and optional input fields are added within a version.

## Persistent interface operations

Configure `interfaces.collection` to enable the persistent interface operations.
They are available through HTTP and matching `@tanstack/cms-api/start` functions:

| Operation | Access | Result |
| --- | --- | --- |
| `listInterfaces` | Content read | Published metadata; admins also see review drafts. |
| `getInterfaceEditor` | Unscoped admin | Latest definition, committed revision, and pending version. |
| `getInterfaceMetadata` | Content read | Resolve a published URL without executing its data sources; invisible interfaces return null. |
| `generateInterface` | Unscoped admin, agent use | A code-mode definition and tested preview; no save. |
| `previewInterface` | Unscoped admin | Execute a supplied draft definition and state. |
| `previewInterfaceEvent` | Unscoped admin | Test a draft button handler without saving its proposals. |
| `submitInterface` | Unscoped admin | Stage a versioned page/report for CMS review. |
| `readInterface` | Content read | Render a published interface under current source access. |
| `refreshInterfaceComponents` | Content read | Rerun selected live components; changed interface revisions return a full result. |
| `getInterfaceScheduleStatus` | Unscoped admin | Read the approved schedule, next run, pause state, and last outcome. |
| `setInterfaceSchedulePaused` | Unscoped admin | Pause/resume immediately with an expected revision and audit record. |
| `refreshInterfaceSnapshot` | Unscoped admin | Publish a fresh snapshot of the approved definition; defer while edits await review. |
| `dispatchInterfaceEvent` | Content read | Execute a saved button; proposed edits also require content write. |

Generation needs `ai.textAdapter` and the code-mode runtime peers. Reading,
refreshing, previewing supplied definitions, and running saved actions do not
invoke a model. These operations are not publication tools for the content
agent; publication uses `approveChange` and the existing review gate.
See [persistent pages and reports](../schema/building-pages#persistent-code-mode-pages-and-reports)
for definitions, bindings, limits, and snapshot access.

## Customer agent chat

`agentChat({ messages, includeToolResults? })` accepts 1–40 user/assistant
messages, each bounded to 8,000 characters. Its default response remains
`{ reply }`. Set `includeToolResults: true` to also receive `toolResults`, an
array of actual authorized executions: `{ name, kind, status, result }`. Results
are JSON-compatible and include query evidence or staged proposal receipts.
They are not inferred from the model's answer.

The chat advertises tools allowed by the caller's permissions and executes them
through `runOp`. Tool validation errors are returned to the model so it can
correct arguments; unexpected failures return a generic message. Record changes
stay in review, with `pendingVersion` receipts for optimistic human approval.
Apps can add server-only `ai.agentInstructions` and opt-in `agent` operations
for domain workflows. Publishing operations must remain outside the tool catalog.

Provider failures use generic messages so SDK errors cannot expose credentials.
If a provider fails after a successful write tool, the response preserves the
actual proposal receipts for review before retrying.
