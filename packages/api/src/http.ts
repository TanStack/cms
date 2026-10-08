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
 * - `GET /api/ops` — operation catalog (name, description, method).
 * - `GET|POST /api/ops/:name` — run a UI operation (query params for GET,
 *   JSON body for POST). This is the transport `@tanstack/cms-client` uses.
 * - `GET|POST /api/cms` — the WebMCP JSON-RPC op dispatcher
 *   (`{ op, input }`), for in-browser agent tool handlers.
 * - `GET|POST|DELETE /api/mcp` — the Streamable HTTP MCP server.
 * - `GET /api/media/:name` — uploaded media bytes.
 *
 * The individual `handle*` functions are also exported so TanStack Start
 * route files (in `@tanstack/cms-ui-react`) can delegate to them.
 */
import { opSchemas } from '@tanstack/cms-core'
import { requireAdmin, runOp, verifyMcpAccess } from '@tanstack/cms-core/server'
import { cmsMcp } from './mcp'
import { readImage } from './media'
import { ops } from './ops'
import type { CmsOpName } from './ops'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function errorStatus(message: string): number {
  if (/^unauthorized/i.test(message)) return 401
  if (/^forbidden/i.test(message)) return 403
  if (/not found/i.test(message)) return 404
  return 500
}

function opError(e: unknown): Response {
  const message = e instanceof Error ? e.message : 'Operation failed'
  return json({ error: message }, errorStatus(message))
}

/** Run a UI operation by name: `POST /api/ops/:name` (JSON body). */
export async function handleOpApi(
  request: Request,
  name: string,
): Promise<Response> {
  const op = (ops as Record<string, (typeof ops)[CmsOpName]>)[name]
  if (!op) return json({ error: `Unknown operation: ${name}` }, 404)
  // POST with a JSON body works for every operation (this is what
  // `@tanstack/cms-client` uses). GET ops additionally accept query params.
  const isGetQuery = request.method === 'GET' && op.method === 'GET'
  if (request.method !== 'POST' && !isGetQuery) {
    return json({ error: `Use POST for operation ${name}` }, 405)
  }
  let raw: unknown
  try {
    if (isGetQuery) {
      const url = new URL(request.url)
      raw = Object.fromEntries(url.searchParams.entries())
    } else {
      raw = request.headers.get('content-type')?.includes('application/json')
        ? await request.json()
        : {}
    }
  } catch {
    return json({ error: 'Invalid request body' }, 400)
  }
  const parsed = op.input.safeParse(raw ?? {})
  if (!parsed.success) {
    return json({ error: parsed.error.message }, 400)
  }
  try {
    const result = await op.run(parsed.data as never, { request })
    return json({ result })
  } catch (e) {
    return opError(e)
  }
}

/**
 * WebMCP JSON-RPC dispatcher: `POST /api/cms` with `{ op, input }`.
 * Used by in-page WebMCP tool handlers (which run in the browser and can't
 * touch the server store directly).
 */
export async function handleCmsApi(request: Request): Promise<Response> {
  if (request.method === 'GET') {
    return json({
      ops: opSchemas.map((o) => ({
        name: o.name,
        description: o.description,
      })),
    })
  }
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }
  let body: { op?: string; input?: unknown }
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid JSON body' }, 400)
  }
  const op = opSchemas.find((o) => o.name === body.op)
  if (!op) return json({ error: `Unknown op: ${body.op}` }, 400)
  if (
    op.name === 'create_document' ||
    op.name === 'update_document' ||
    op.name === 'delete_document' ||
    op.name === 'unpublish_document' ||
    op.name === 'restore_revision' ||
    op.name === 'schedule_document'
  ) {
    try {
      await requireAdmin(request)
    } catch (e) {
      return json(
        { error: e instanceof Error ? e.message : 'Forbidden' },
        403,
      )
    }
  }
  const parsed = op.inputSchema.safeParse(body.input ?? {})
  if (!parsed.success) {
    return json({ error: parsed.error.message }, 400)
  }
  try {
    const result = runOp(op.name, parsed.data, 'webmcp')
    return json({ result })
  } catch (e) {
    return json(
      { error: e instanceof Error ? e.message : 'Operation failed' },
      400,
    )
  }
}

/** MCP endpoint: `GET|POST|DELETE /api/mcp` (Streamable HTTP). */
export async function handleMcpApi(request: Request): Promise<Response> {
  const access = await verifyMcpAccess(request)
  if (!access.allowed) {
    return json(
      { error: access.reason ?? 'Unauthorized MCP request' },
      401,
    )
  }
  return cmsMcp.fetch(request)
}

/** Serve uploaded media: `GET /api/media/:name`. */
export function handleMediaApi(request: Request, name: string): Response {
  void request
  const file = readImage(name)
  if (!file) return new Response('Not found', { status: 404 })
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'Content-Type': file.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}

export interface CmsApiHandlerOptions {
  /**
   * Path prefix the handler is mounted under (default `''`). The handler
   * strips it before routing, so `createCmsApiHandler({ prefix: '/api' })`
   * mounted at `/api/*` behaves like the root-mounted handler.
   */
  prefix?: string
}

/**
 * Compose every API surface into one `(request) => Response` handler.
 * Mount it at `/api/*` (or anywhere, with `prefix`).
 */
export function createCmsApiHandler(
  options: CmsApiHandlerOptions = {},
): (request: Request) => Promise<Response> {
  const prefix = options.prefix ?? ''
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    let path = url.pathname
    if (prefix && path.startsWith(prefix)) {
      path = path.slice(prefix.length) || '/'
    }

    if (path === '/api/ops' && request.method === 'GET') {
      return json({
        ops: (Object.entries(ops) as Array<[string, (typeof ops)[CmsOpName]]>).map(
          ([name, op]) => ({ name, description: op.description, method: op.method }),
        ),
      })
    }
    const opMatch = /^\/api\/ops\/([A-Za-z0-9_]+)$/.exec(path)
    const opName = opMatch?.[1]
    if (opName) {
      return handleOpApi(request, opName)
    }
    if (path === '/api/cms') {
      return handleCmsApi(request)
    }
    if (path === '/api/mcp') {
      return handleMcpApi(request)
    }
    const mediaMatch = /^\/api\/media\/([^/]+)$/.exec(path)
    const mediaName = mediaMatch?.[1]
    if (mediaName && request.method === 'GET') {
      return handleMediaApi(request, mediaName)
    }
    return json({ error: `Not found: ${path}` }, 404)
  }
}
