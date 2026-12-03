/**
 * `@tanstack/cms-api/http` — the CMS as a mountable HTTP API.
 *
 * `createCmsApiHandler()` returns a WinterTC `(request: Request) => Response`
 * handler covering every API surface. Mount it in any server:
 *
 * ```ts
 * // Nitro / Hono / Express-style (any WinterTC-compatible server)
 * import { createCmsApiHandler } from '@tanstack/cms-api/http'
 * const handleCmsApi = createCmsApiHandler()
 * // e.g. Hono: app.all('/api/*', (c) => handleCmsApi(c.req.raw))
 * ```
 *
 * Routes:
 * - `GET /api/cms/v1` — operation catalog (name, description, method, access).
 * - `GET /api/cms/v1/openapi.json` — OpenAPI 3.1 document.
 * - `GET /api/cms/v1/health` — storage and schema check (no auth).
 * - `GET|POST /api/cms/v1/ops/:name` — run an operation (JSON body for POST,
 *   `?input=<json>` for GET read ops). This is what `@tanstack/cms-client` uses.
 *
 * Errors are always `{ error: { code, message, details? } }` with the
 * matching HTTP status.
 * - `GET|POST /api/cms` — the WebMCP JSON-RPC op dispatcher
 *   (`{ op, input }`), for in-browser agent tool handlers.
 * - `GET|POST|DELETE /api/mcp` — the Streamable HTTP MCP server.
 * - `GET /api/media/:name` — uploaded media bytes.
 * - `GET /sitemap.xml`, `GET /robots.txt` — SEO files.
 *
 * `handleRedirect(request)` resolves the redirects collection; call it from
 * your server's not-found path or middleware.
 *
 * The individual `handle*` functions are also exported so TanStack Start
 * route files (in `@tanstack/cms-ui-react`) can delegate to them.
 */
import {
  agentOpSchemas,
  cmsLogger,
  getCmsConfig,
  runWithCmsConfig,
} from '@tanstack/cms-core'
import type {
  CmsConfig,
  CmsSession,
  ResolvedCmsConfig,
} from '@tanstack/cms-core'
import {
  buildRobots,
  buildSitemap,
  resolveRedirect,
  resolveSiteUrl,
  CmsError,
  DEFAULT_MAX_UPLOAD_BYTES,
  isCmsError,
  isDevAuth,
  statusForCode,
  mediaResponseHeaders,
  readMedia,
  accessContext,
  assertReadable,
  assertTrustedOrigin,
  canReadDocument,
  clientKey,
  rateLimit,
  requirePermission,
  resolveSession,
  runOp,
  saveMedia,
  snapWidth,
  snapHeight,
  storageHealth,
  onCmsEvent,
  cmsEventDocument,
  cmsEventPreviousDocument,
  cmsEventScope,
  verifyMcpAccess,
} from '@tanstack/cms-core/server'
import type {
  AccessContext,
  CmsErrorCode,
  ImageFormat,
  ImageTransform,
  CmsEvent,
} from '@tanstack/cms-core/server'
import type { CmsMcpHandler } from './mcp'
import { agentActorName, allOps, findOp, invokeAnyOp } from './ops'
import { CMS_API_BASE, CMS_API_VERSION, buildOpenApiDocument } from './openapi'
import type { ResolvedOp } from './ops'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * Op results depend on the session (drafts, field access), so shared caches
 * must never store them.
 */
function uncacheable(res: Response): Response {
  res.headers.set('cache-control', 'private, no-store')
  res.headers.append('vary', 'Cookie, Authorization')
  return res
}

/** Every API error body: `{ error: { code, message, details? } }`. */
function errorJson(
  code: CmsErrorCode,
  message: string,
  details?: unknown,
): Response {
  return json(
    new CmsError(message, code, details).toJSON(),
    statusForCode(code),
  )
}

const DEFAULT_MAX_JSON_BYTES = 4 * 1024 * 1024

/** Parse a JSON body, refusing anything over `security.maxJsonBytes`. */
async function readJson(request: Request): Promise<unknown> {
  const max = getCmsConfig().security?.maxJsonBytes ?? DEFAULT_MAX_JSON_BYTES
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > max) {
    throw new CmsError('Request body is too large.', 'PAYLOAD_TOO_LARGE')
  }
  const text = new TextDecoder().decode(await readBodyLimited(request, max))
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    throw new CmsError('Invalid JSON body.', 'BAD_REQUEST')
  }
}

const requestIds = new WeakMap<Request, string>()
const REQUEST_ID = /^[\w.:-]{1,128}$/

/**
 * The request's id: its `x-request-id` header when well-formed, else a
 * generated UUID. Stable for the life of the request.
 */
export function requestIdFor(request: Request): string {
  let id = requestIds.get(request)
  if (!id) {
    const incoming = request.headers.get('x-request-id')
    id = incoming && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID()
    requestIds.set(request, id)
  }
  return id
}

function opError(e: unknown, request: Request): Response {
  if (isCmsError(e)) {
    const res = json(e.toJSON(), e.status)
    const retry = (e.details as { retryAfterSeconds?: number } | undefined)
      ?.retryAfterSeconds
    if (e.code === 'RATE_LIMITED' && retry) {
      res.headers.set('retry-after', String(retry))
    }
    return res
  }
  const requestId = requestIdFor(request)
  cmsLogger().error(`[tanstack-cms] request ${requestId} failed:`, e)
  const message = e instanceof Error ? e.message : 'Operation failed'
  return errorJson('INTERNAL', isDevAuth() ? message : 'Internal error', {
    requestId,
  })
}

/**
 * Run an operation by name: `POST /api/cms/v1/ops/:name` with a JSON body
 * (every op), or `GET` for read ops with the input as `?input=<json>` (or
 * flat string params).
 */
export async function handleOpApi(
  request: Request,
  name: string,
): Promise<Response> {
  return uncacheable(await runOpRequest(request, name))
}

async function runOpRequest(request: Request, name: string): Promise<Response> {
  let op: ResolvedOp | undefined
  try {
    op = findOp(name)
  } catch (e) {
    return opError(e, request)
  }
  if (!op) return errorJson('NOT_FOUND', `Unknown operation: ${name}`)
  const isGetQuery = request.method === 'GET' && op.method === 'GET'
  if (request.method !== 'POST' && !isGetQuery) {
    return errorJson('METHOD_NOT_ALLOWED', `Use POST for operation ${name}`)
  }
  let raw: unknown
  try {
    if (isGetQuery) {
      const params = new URL(request.url).searchParams
      const input = params.get('input')
      if (input !== null) {
        try {
          raw = JSON.parse(input)
        } catch {
          throw new CmsError('Invalid JSON in `input`.', 'BAD_REQUEST')
        }
      } else {
        raw = Object.fromEntries(params.entries())
      }
    } else {
      raw = request.headers.get('content-type')?.includes('application/json')
        ? await readJson(request)
        : {}
    }
  } catch (e) {
    return opError(e, request)
  }
  try {
    // `invokeAnyOp` validates `raw` through the op's Standard Schema exactly
    // once (throwing a `BAD_REQUEST` CmsError with the schema's issues on a
    // bad input), so there is no separate pre-validation here.
    const result = await invokeAnyOp(name, raw ?? {}, {
      request,
      actor: 'api',
    })
    return json({ result })
  } catch (e) {
    return opError(e, request)
  }
}

/**
 * WebMCP JSON-RPC dispatcher: `POST /api/cms` with `{ op, input }`.
 * Used by in-page WebMCP tool handlers (which run in the browser and can't
 * touch the server store directly).
 */
export async function handleCmsApi(request: Request): Promise<Response> {
  return uncacheable(await dispatchCmsApi(request))
}

async function dispatchCmsApi(request: Request): Promise<Response> {
  if (request.method === 'GET') {
    return json({
      ops: agentOpSchemas().map((o) => ({
        name: o.name,
        description: o.description,
        kind: o.kind,
      })),
    })
  }
  if (request.method !== 'POST') {
    return errorJson('METHOD_NOT_ALLOWED', 'Method not allowed')
  }
  let body: { op?: string; input?: unknown }
  try {
    body = (await readJson(request)) as typeof body
  } catch (e) {
    return opError(e, request)
  }
  const op = agentOpSchemas().find((o) => o.name === body.op)
  if (!op) return errorJson('BAD_REQUEST', `Unknown op: ${String(body.op)}`)
  try {
    assertTrustedOrigin(request)
    const session = await resolveSession(request)
    await requirePermission('agent.use', session)
    await rateLimit('mcp', request, session)
    const access = accessContext({
      session,
      mode: 'edit',
      agent: agentActorName('webmcp', session),
    })
    // `runOp` validates the input through the op's Standard Schema once; no
    // separate pre-validation here.
    const result = await runOp(op.name, body.input ?? {}, 'webmcp', access)
    return json({ result })
  } catch (e) {
    return opError(e, request)
  }
}

/**
 * MCP endpoint: `GET|POST|DELETE /api/mcp` (Streamable HTTP). MCP is opt-in —
 * pass the server from `@tanstack/cms-api/mcp`:
 * `handleMcpApi(request, cmsMcp)`. Keeping it a parameter means an API that
 * doesn't serve MCP never imports `@tanstack/ai-mcp` into its bundle.
 */
export async function handleMcpApi(
  request: Request,
  mcp: CmsMcpHandler,
): Promise<Response> {
  let access: Awaited<ReturnType<typeof verifyMcpAccess>>
  try {
    assertTrustedOrigin(request)
    access = await verifyMcpAccess(request)
    if (access.allowed) await rateLimit('mcp', request, access.session)
  } catch (e) {
    return opError(e, request)
  }
  if (!access.allowed) {
    return errorJson(
      access.reason?.startsWith('Forbidden') ? 'FORBIDDEN' : 'UNAUTHORIZED',
      access.reason ?? 'Unauthorized MCP request',
    )
  }
  const session = access.session
  try {
    // Start/H3 may provide a Request proxy. Node's native constructor cannot
    // read its private slots when passed the proxy as the input request.
    const boundedRequest = new Request(request.url, {
      method: request.method,
      headers: request.headers,
      signal: request.signal,
      body:
        request.method === 'POST'
          ? ((await readBodyLimited(
              request,
              getCmsConfig().security?.maxJsonBytes ?? DEFAULT_MAX_JSON_BYTES,
            )) as BodyInit)
          : undefined,
    })
    if (!session) {
      return errorJson('UNAUTHORIZED', 'Unauthorized MCP request')
    }
    const agent = accessContext({
      session,
      mode: 'edit',
      agent: agentActorName('mcp', session),
    })
    return await mcp.fetch(boundedRequest, agent)
  } catch (e) {
    return opError(e, request)
  }
}

const IMAGE_FORMATS = new Set<ImageFormat>(['webp', 'avif', 'png', 'jpeg'])

/**
 * Serve media: `GET /api/media/:id[?w=640&h=480&format=webp&q=80]`. Transforms
 * need the optional `sharp` package; widths/heights snap to `IMAGE_WIDTHS`.
 * `format=auto` picks AVIF/WebP from the `Accept` header. When both `w` and `h`
 * are given and the aspect ratio differs, the crop is centered on the asset's
 * focal point (center when none is set).
 */
export async function handleMediaApi(
  request: Request,
  name: string,
): Promise<Response> {
  const url = new URL(request.url)
  const w = Number(url.searchParams.get('w') ?? url.searchParams.get('width'))
  const h = Number(url.searchParams.get('h') ?? url.searchParams.get('height'))
  let format = url.searchParams.get('format') ?? undefined
  if (format === 'auto') {
    const accept = request.headers.get('accept') ?? ''
    format = accept.includes('image/avif')
      ? 'avif'
      : accept.includes('image/webp')
        ? 'webp'
        : undefined
  }
  const q = Number(url.searchParams.get('q'))
  const transform: ImageTransform = {
    ...(Number.isFinite(w) && w > 0 ? { width: snapWidth(w) } : {}),
    ...(Number.isFinite(h) && h > 0 ? { height: snapHeight(h) } : {}),
    ...(format && IMAGE_FORMATS.has(format as ImageFormat)
      ? { format: format as ImageFormat }
      : {}),
    ...(Number.isFinite(q) && q > 0 ? { quality: q } : {}),
  }
  let file
  try {
    // Resolve the session so a pending (staged) asset is served to its
    // uploader — exactly how a draft document preview is shown to its author.
    const session = await resolveSession(request)
    file = await readMedia(name, transform, {
      beforeTransform: () => rateLimit('transform', request),
      session,
    })
  } catch (e) {
    return opError(e, request)
  }
  if (!file) return errorJson('NOT_FOUND', `No media: ${name}`)
  if (file.redirect) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: file.redirect,
        'Cache-Control': 'public, max-age=3600',
      },
    })
  }
  const etag = `"${file.record.id}${
    file.transformed
      ? `-${transform.width ?? 0}x${transform.height ?? 0}-${transform.format ?? ''}-${transform.quality ?? ''}`
      : ''
  }"`
  const headers = mediaResponseHeaders(file, etag)
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers })
  }
  if (request.method === 'HEAD') {
    return new Response(null, { headers })
  }
  return new Response(file.bytes as BodyInit, { headers })
}

async function readBodyLimited(
  request: Request,
  limit: number,
): Promise<Uint8Array> {
  const tooLarge = () =>
    new CmsError('Upload is too large.', 'PAYLOAD_TOO_LARGE', {
      maxBytes: limit,
    })
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Array<Uint8Array> = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel().catch(() => {})
      throw tooLarge()
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

/**
 * Upload media: `POST /api/media` with `multipart/form-data` (`file`, plus
 * optional `alt`, `caption`, `credit`, `description`, `tags`) or a raw body.
 * Accepts images and non-images (video, audio, PDF, documents) subject to the
 * `uploads.accept` policy. Returns `{ result: MediaItem }`.
 */
export async function handleMediaUploadApi(
  request: Request,
): Promise<Response> {
  try {
    assertTrustedOrigin(request)
    const session = await requirePermission('media.upload', request)
    await rateLimit('upload', request, session)
    const maxBytes =
      getCmsConfig().uploads?.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES
    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > maxBytes + 64 * 1024) {
      throw new CmsError('Upload is too large.', 'PAYLOAD_TOO_LARGE', {
        maxBytes,
      })
    }
    const type = request.headers.get('content-type') ?? ''
    // Count bytes as they arrive: Content-Length can be absent or understated.
    const body = await readBodyLimited(request, maxBytes + 64 * 1024)
    let bytes: Uint8Array
    let hintMime: string | undefined
    let filename: string | undefined
    const meta: {
      alt?: string
      caption?: string
      credit?: string
      description?: string
      tags?: Array<string>
    } = {}
    const str = (v: FormDataEntryValue | string | null) =>
      typeof v === 'string' && v ? v : undefined
    if (type.includes('multipart/form-data')) {
      const form = await new Response(body as BodyInit, {
        headers: { 'content-type': type },
      }).formData()
      const file = form.get('file')
      if (!file || typeof file === 'string') {
        throw new CmsError('Expected a `file` field.', 'BAD_REQUEST')
      }
      bytes = new Uint8Array(await file.arrayBuffer())
      hintMime = file.type
      filename = file.name
      meta.alt = str(form.get('alt'))
      meta.caption = str(form.get('caption'))
      meta.credit = str(form.get('credit'))
      meta.description = str(form.get('description'))
      const tags = str(form.get('tags'))
      if (tags)
        meta.tags = tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
    } else {
      bytes = body
      hintMime = type.split(';')[0]
      const params = new URL(request.url).searchParams
      filename = params.get('filename') ?? undefined
      meta.alt = str(params.get('alt'))
    }
    const item = await saveMedia(bytes, {
      hintMime,
      filename,
      ...meta,
      session,
    })
    return json({ result: item }, 201)
  } catch (e) {
    return opError(e, request)
  }
}

export interface CmsApiHandlerOptions {
  /**
   * Extra path in front of the CMS endpoints (default `''`). The handler
   * strips it before routing, so `createCmsApiHandler({ prefix: '/cms' })`
   * serves `/cms/api/cms/v1/…`, `/cms/api/media/…`, and so on.
   */
  prefix?: string
  /**
   * Explicit config (a `CmsConfig`, or `createCms(...).config`) scoped to
   * this handler via `runWithCmsConfig`. Allows multiple isolated CMS
   * instances in the same server process.
   */
  config?: CmsConfig | ResolvedCmsConfig
  /**
   * Opt in to the Streamable HTTP MCP server at `/api/mcp` by passing `cmsMcp`
   * from `@tanstack/cms-api/mcp`. Omit it and `/api/mcp` answers
   * `NOT_CONFIGURED` — and `@tanstack/ai-mcp` never enters the bundle.
   */
  mcp?: CmsMcpHandler
}

const openStreams = new WeakMap<
  CmsConfig | ResolvedCmsConfig,
  { total: number; perClient: Map<string, number> }
>()

/** Reserve a stream slot for `client`; returns the release function. */
function reserveStream(config: ResolvedCmsConfig, client: string): () => void {
  const scope = cmsEventScope(config)
  let counts = openStreams.get(scope)
  if (!counts) {
    counts = { total: 0, perClient: new Map() }
    openStreams.set(scope, counts)
  }
  const max = config.security?.eventStreams?.max ?? 1000
  const perClient = config.security?.eventStreams?.perClient ?? 10
  const mine = counts.perClient.get(client) ?? 0
  if (counts.total >= max || mine >= perClient) {
    throw new CmsError(
      'Too many open event streams. Close one and try again.',
      'RATE_LIMITED',
      { bucket: 'events', limit: counts.total >= max ? max : perClient },
    )
  }
  counts.total++
  counts.perClient.set(client, mine + 1)
  const c = counts
  let released = false
  return () => {
    if (released) return
    released = true
    c.total--
    const left = (c.perClient.get(client) ?? 1) - 1
    if (left > 0) c.perClient.set(client, left)
    else c.perClient.delete(client)
  }
}

async function canSeeEvent(
  access: AccessContext,
  payload: CmsEvent,
): Promise<boolean> {
  const collection = getCmsConfig().collections[payload.collection]
  if (!collection) return false
  try {
    const doc = cmsEventDocument(payload)
    if (!doc && typeof collection.access?.read === 'function') return false
    const readable = (d: typeof doc) =>
      canReadDocument(access, payload.collection, {
        id: payload.id,
        published: false,
        doc: d ?? null,
      })
    const previous = cmsEventPreviousDocument(payload)
    return (
      readable(doc) ||
      (payload.event === 'document.updated' && !!previous && readable(previous))
    )
  } catch {
    return false
  }
}

/**
 * `GET /api/cms/v1/events` — Server-Sent Events stream of CMS content
 * lifecycle changes (`document.created`, `document.updated`,
 * `document.published`, `document.unpublished`, `document.deleted`).
 * Supports `?collection=<name>` filtering. Requires `content.read`; events
 * are limited to collections (and documents) the session may read, and open
 * streams are capped (`security.eventStreams`).
 */
export async function handleEventsApi(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const collectionFilter = url.searchParams.get('collection')
  let session: CmsSession
  let release: () => void
  try {
    session = await requirePermission('content.read', request)
    if (collectionFilter) {
      if (!getCmsConfig().collections[collectionFilter]) {
        throw new CmsError(
          `Unknown collection: ${collectionFilter}`,
          'NOT_FOUND',
        )
      }
      assertReadable(accessContext({ session, mode: 'edit' }), collectionFilter)
    }
    release = reserveStream(getCmsConfig(), clientKey(request, session))
  } catch (e) {
    return opError(e, request)
  }
  const encoder = new TextEncoder()
  let unsubscribe: (() => void) | null = null
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    if (heartbeat) clearInterval(heartbeat)
    unsubscribe?.()
    unsubscribe = null
    release()
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `event: connected\ndata: ${JSON.stringify({ ok: true, collection: collectionFilter })}\n\n`,
        ),
      )
      unsubscribe = onCmsEvent((payload) => {
        void (async () => {
          if (stopped) return
          if (collectionFilter && payload.collection !== collectionFilter)
            return
          // A long-lived connection must not retain revoked/expired access.
          session = await resolveSession(request, { fresh: true })
          if (!session.permissions.includes('content.read')) {
            stop()
            controller.close()
            return
          }
          const access = accessContext({ session, mode: 'edit' })
          if (!(await canSeeEvent(access, payload))) return
          const msg = JSON.stringify({
            event: payload.event,
            collection: payload.collection,
            id: payload.id,
            at: payload.at,
          })
          try {
            controller.enqueue(encoder.encode(`data: ${msg}\n\n`))
          } catch {
            stop()
          }
        })().catch(() => {
          stop()
          try {
            controller.close()
          } catch {
            /* closed */
          }
        })
      })

      heartbeat = setInterval(() => {
        void (async () => {
          if (stopped) return
          session = await resolveSession(request, { fresh: true })
          if (!session.permissions.includes('content.read')) {
            stop()
            controller.close()
            return
          }
          controller.enqueue(encoder.encode(': keepalive\n\n'))
        })().catch(() => {
          stop()
          try {
            controller.close()
          } catch {
            /* closed */
          }
        })
      }, 30000)
      heartbeat.unref?.()

      request.signal.addEventListener(
        'abort',
        () => {
          stop()
          try {
            controller.close()
          } catch {
            // already closed
          }
        },
        { once: true },
      )
    },
    cancel() {
      stop()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  })
}

/**
 * `GET /api/cms/v1/health` — no auth. `200 { ok: true, schema? }` when
 * storage answers and its schema is current, else `503 { ok: false }` (the
 * cause goes to the logger, not the response).
 */
export async function handleHealthApi(request: Request): Promise<Response> {
  const health = await storageHealth()
  if (!health.ok) {
    cmsLogger().error(
      `[tanstack-cms] health check failed (request ${requestIdFor(request)}): ${health.error}`,
    )
  }
  const res = health.ok
    ? json({ ok: true, ...(health.schema ? { schema: health.schema } : {}) })
    : json({ ok: false }, 503)
  res.headers.set('cache-control', 'no-store')
  return res
}

/** `GET /sitemap.xml` — published documents of collections with a `path`. */
export async function handleSitemapApi(request: Request): Promise<Response> {
  if (getCmsConfig().seo?.sitemap === false) {
    return new Response('Not found', { status: 404 })
  }
  try {
    return new Response(await buildSitemap(resolveSiteUrl(request)), {
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        'cache-control': 'public, max-age=300',
      },
    })
  } catch (e) {
    return opError(e, request)
  }
}

/** `GET /robots.txt`. */
export function handleRobotsApi(request: Request): Response {
  return new Response(buildRobots(resolveSiteUrl(request)), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  })
}

/**
 * A redirect `Response` when the request path is in the redirects
 * collection, else null. Only `GET` / `HEAD` are redirected.
 */
export async function handleRedirect(
  request: Request,
): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const url = new URL(request.url)
  const match = await resolveRedirect(url.pathname)
  if (!match) return null
  const location = new URL(match.to, url)
  if (match.to.startsWith('/') && !location.search) location.search = url.search
  return new Response(null, {
    status: match.status,
    headers: { location: location.toString() },
  })
}

/**
 * Compose every API surface into one `(request) => Response` handler.
 * Mount it at the site root (or under a path, with `prefix`).
 */
export function createCmsApiHandler(
  options: CmsApiHandlerOptions = {},
): (request: Request) => Promise<Response> {
  const prefix = options.prefix ?? ''
  const dispatch = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    let path = url.pathname
    if (prefix && path.startsWith(prefix)) {
      path = path.slice(prefix.length) || '/'
    }

    if (path === CMS_API_BASE || path.startsWith(`${CMS_API_BASE}/`)) {
      const res = await handleVersionedApi(
        request,
        path.slice(CMS_API_BASE.length),
      )
      res.headers.set('x-cms-api-version', CMS_API_VERSION)
      return res
    }
    if (path === '/api/cms') {
      return handleCmsApi(request)
    }
    if (path === '/api/mcp') {
      if (!options.mcp) {
        return errorJson(
          'NOT_CONFIGURED',
          "MCP is not enabled. Mount it: import { cmsMcp } from '@tanstack/cms-api/mcp' " +
            'and pass `createCmsApiHandler({ mcp: cmsMcp })`.',
        )
      }
      return handleMcpApi(request, options.mcp)
    }
    if (path === '/api/media' && request.method === 'POST') {
      return handleMediaUploadApi(request)
    }
    const mediaMatch = /^\/api\/media\/([^/]+)$/.exec(path)
    const mediaName = mediaMatch?.[1]
    if (mediaName && (request.method === 'GET' || request.method === 'HEAD')) {
      return handleMediaApi(request, mediaName)
    }
    if (path === '/sitemap.xml' && request.method === 'GET') {
      return handleSitemapApi(request)
    }
    if (path === '/robots.txt' && request.method === 'GET') {
      return handleRobotsApi(request)
    }
    return errorJson('NOT_FOUND', `Not found: ${path}`)
  }

  const tagged = async (request: Request): Promise<Response> => {
    const res = await dispatch(request)
    try {
      res.headers.set('x-request-id', requestIdFor(request))
    } catch {
      // Responses with immutable headers (proxied fetches) go out untagged.
    }
    return res
  }

  return (request: Request): Promise<Response> =>
    options.config
      ? runWithCmsConfig(options.config, () => tagged(request))
      : tagged(request)
}

async function handleVersionedApi(
  request: Request,
  rest: string,
): Promise<Response> {
  if ((rest === '' || rest === '/') && request.method === 'GET') {
    return json({
      version: CMS_API_VERSION,
      ops: Object.values(allOps()).map((op) => ({
        name: op.name,
        description: op.description,
        method: op.method,
        access: op.access,
        source: op.source,
        ...(op.agent ? { agent: op.agent } : {}),
      })),
    })
  }
  if (rest === '/openapi.json' && request.method === 'GET') {
    return json(
      buildOpenApiDocument({ serverUrl: new URL(request.url).origin }),
    )
  }
  if (rest === '/events' && request.method === 'GET') {
    return handleEventsApi(request)
  }
  if (rest === '/health' && request.method === 'GET') {
    return handleHealthApi(request)
  }
  const opName = /^\/ops\/([A-Za-z0-9_]+)$/.exec(rest)?.[1]
  if (opName) return handleOpApi(request, opName)
  return errorJson('NOT_FOUND', `Not found: ${CMS_API_BASE}${rest}`)
}
