/**
 * Server-side session resolution and authorization guards.
 *
 * Calls the app's configured `auth.getUser({ request })` (registered via
 * `defineCms({ auth })`) using the incoming HTTP Request from TanStack Start,
 * and normalizes the result into a `CmsSession` (`{ isAuthenticated, isAdmin, user }`).
 */
import { getRequest } from '@tanstack/react-start/server'
import { getCmsConfig } from '../config'
import {
  DEFAULT_UNCONFIGURED_SESSION,
  normalizeSession,
} from '../lib/auth'
import type { CmsSession } from '../lib/auth'

function currentRequest(explicit?: Request): Request {
  if (explicit) return explicit
  try {
    return getRequest()
  } catch {
    return new Request('http://localhost/')
  }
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
