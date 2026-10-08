/**
 * Server-side session resolution and authorization guards.
 *
 * Framework-agnostic: calls the app's configured `auth.getUser({ request })`
 * (registered via `defineCms({ auth })`) with an explicitly passed Request,
 * and normalizes the result into a `CmsSession`
 * (`{ isAuthenticated, isAdmin, user }`). Transports (TanStack Start server
 * functions, the HTTP API handler) pass the incoming request in; when none
 * is available a dummy request is used (auth providers that need real
 * headers/cookies should always receive an explicit request).
 */
import { getCmsConfig } from '../config'
import { DEFAULT_UNCONFIGURED_SESSION, normalizeSession } from '../lib/auth'
import type { CmsSession } from '../lib/auth'

function currentRequest(explicit?: Request): Request {
  if (explicit) return explicit
  return new Request('http://localhost/')
}

/**
 * Resolve the current `CmsSession` for the active request.
 * If the app did not configure `auth` in `defineCms`, defaults to an
 * authenticated admin session so unconfigured examples work out of the box.
 */
export async function resolveSession(request?: Request): Promise<CmsSession> {
  const { auth } = getCmsConfig()
  if (!auth) return DEFAULT_UNCONFIGURED_SESSION
  const req = currentRequest(request)
  const result = await auth.getUser({ request: req })
  return normalizeSession(result)
}

/** Throw if the current request is not authenticated. */
export async function requireAuthenticated(
  request?: Request,
): Promise<CmsSession> {
  const session = await resolveSession(request)
  if (!session.isAuthenticated) {
    throw new Error('Unauthorized: authentication required.')
  }
  return session
}

/** Throw if the current request is not an administrator. */
export async function requireAdmin(request?: Request): Promise<CmsSession> {
  const session = await resolveSession(request)
  if (!session.isAdmin) {
    throw new Error('Forbidden: administrator access required.')
  }
  return session
}

/** Throw if the current request is not an admin, editor, or author. */
export async function requireEditor(request?: Request): Promise<CmsSession> {
  const session = await resolveSession(request)
  const role = session.user?.role
  if (!session.isAdmin && role !== 'editor' && role !== 'author') {
    throw new Error('Forbidden: editor or administrator access required.')
  }
  return session
}

/**
 * Verify whether an incoming HTTP MCP request is authorized based on `defineCms({ mcp })`
 * or `CMS_MCP_API_KEY`. Defaults to `{ allowed: true }` when unconfigured so local demos
 * work out of the box.
 */
export async function verifyMcpAccess(
  request: Request,
): Promise<{ allowed: boolean; reason?: string }> {
  const mcpCfg = getCmsConfig().mcp
  const expectedKey = mcpCfg?.apiKey ?? process.env.CMS_MCP_API_KEY

  if (expectedKey) {
    const authHeader = request.headers.get('authorization') ?? ''
    const bearerToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : ''
    const headerKey = request.headers.get('x-cms-api-key')?.trim() ?? ''
    if (bearerToken === expectedKey || headerKey === expectedKey) {
      return { allowed: true }
    }
    if (mcpCfg?.requireAuth) {
      const session = await resolveSession(request)
      if (session.isAdmin) {
        return { allowed: true }
      }
    }
    return { allowed: false, reason: 'Invalid or missing MCP API key.' }
  }

  if (mcpCfg?.requireAuth) {
    const session = await resolveSession(request)
    if (session.isAdmin) {
      return { allowed: true }
    }
    return {
      allowed: false,
      reason: 'Forbidden: administrator session required for MCP access.',
    }
  }

  return { allowed: true }
}
