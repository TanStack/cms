/**
 * Request hardening shared by every transport: a CSRF origin check for
 * cookie-authenticated writes, and per-client rate limits.
 *
 * Server-only.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { getCmsConfig } from '../config'
import { CmsError } from '../errors'
import type { ResolvedCmsConfig, CmsRateLimit, RateLimitStore } from '../config'
import type { CmsSession } from '../lib/auth'

/** Prefix of every CMS API key. */
export const API_KEY_PREFIX = 'tscms_'

export type RateLimitBucket =
  | 'ai'
  | 'upload'
  | 'mcp'
  | 'auth'
  | 'transform'
  | 'preview'

const MINUTE = 60_000

export const DEFAULT_RATE_LIMITS: Record<RateLimitBucket, CmsRateLimit> = {
  ai: { limit: 30, windowMs: MINUTE },
  upload: { limit: 60, windowMs: MINUTE },
  mcp: { limit: 300, windowMs: MINUTE },
  auth: { limit: 20, windowMs: MINUTE },
  transform: { limit: 120, windowMs: MINUTE },
  preview: { limit: 60, windowMs: MINUTE },
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function requestHosts(request: Request): Array<string> {
  const hosts = [new URL(request.url).host]
  if (getCmsConfig().security?.trustForwardedHost) {
    const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0]
    if (forwarded) hosts.push(forwarded.trim())
  }
  const host = request.headers.get('host')
  if (host) hosts.push(host)
  return hosts
}

/**
 * Whether the request carries a credential a browser never attaches on its
 * own: a CMS API key, or the shared MCP key. Any other `Authorization`
 * value (or none) still leaves cookie auth in play.
 */
function presentsApiCredential(request: Request): boolean {
  const header = request.headers.get('authorization') ?? ''
  const token =
    (header.startsWith('Bearer ') ? header.slice(7).trim() : '') ||
    request.headers.get('x-cms-api-key')?.trim() ||
    ''
  if (!token) return false
  if (token.startsWith(API_KEY_PREFIX)) return true
  const shared = getCmsConfig().mcp?.apiKey ?? process.env.CMS_MCP_API_KEY
  if (!shared) return false
  const digest = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(digest(token), digest(shared))
}

function originAllowed(origin: string, request: Request): boolean {
  let host: string
  try {
    host = new URL(origin).host
  } catch {
    return false
  }
  if (requestHosts(request).includes(host)) return true
  const extra = getCmsConfig().security?.allowedOrigins ?? []
  return extra.some((o) => o.replace(/\/$/, '') === origin)
}

/**
 * Reject cross-site writes that ride on ambient credentials (cookies).
 * Requests authenticated by a CMS API key (or the shared MCP key) are
 * exempt, since browsers never attach those automatically. Throws
 * `FORBIDDEN`.
 */
export function assertTrustedOrigin(request: Request | undefined): void {
  if (!request || SAFE_METHODS.has(request.method.toUpperCase())) return
  if (getCmsConfig().security?.disableCsrfCheck) return
  if (presentsApiCredential(request)) return
  const origin = request.headers.get('origin')
  if (origin) {
    if (origin !== 'null' && originAllowed(origin, request)) return
    throw new CmsError(
      `Cross-origin request from ${origin} blocked. Add it to security.allowedOrigins if it's trusted.`,
      'FORBIDDEN',
    )
  }
  const site = request.headers.get('sec-fetch-site')
  if (site === 'cross-site' || site === 'same-site') {
    throw new CmsError('Cross-site request blocked.', 'FORBIDDEN')
  }
}

function memoryStore(): RateLimitStore {
  const windows = new Map<string, { start: number; count: number }>()
  return {
    hit(key, windowMs) {
      const now = Date.now()
      let w = windows.get(key)
      if (!w || now - w.start >= windowMs) {
        if (windows.size > 10_000) {
          for (const [k, v] of windows) {
            if (now - v.start >= windowMs) windows.delete(k)
          }
        }
        w = { start: now, count: 0 }
        windows.set(key, w)
      }
      w.count += 1
      return w.count
    },
  }
}

const stores = new WeakMap<ResolvedCmsConfig, RateLimitStore>()

function storeFor(config: ResolvedCmsConfig): RateLimitStore {
  if (config.security?.rateLimitStore) return config.security.rateLimitStore
  let store = stores.get(config)
  if (!store) {
    store = memoryStore()
    stores.set(config, store)
  }
  return store
}

/** The identity a rate limit counts against: API key, user, then client IP. */
export function clientKey(request?: Request, session?: CmsSession): string {
  if (session?.scope?.apiKeyId) return `key:${session.scope.apiKeyId}`
  if (session?.isAuthenticated && session.user?.id) {
    return `user:${session.user.id}`
  }
  const clientIp = getCmsConfig().security?.clientIp
  const ip = request
    ? clientIp
      ? clientIp(request)
      : request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        request.headers.get('x-real-ip') ||
        request.headers.get('cf-connecting-ip')
    : undefined
  return ip ? `ip:${ip}` : 'anon'
}

/** Count a hit against `bucket`; throws `RATE_LIMITED` once over the limit. */
export async function rateLimit(
  bucket: RateLimitBucket,
  request?: Request,
  session?: CmsSession,
): Promise<void> {
  const config = getCmsConfig()
  const configured = config.security?.rateLimits?.[bucket]
  if (configured === false) return
  const { limit, windowMs } = configured ?? DEFAULT_RATE_LIMITS[bucket]
  const count = await storeFor(config).hit(
    `${bucket}:${clientKey(request, session)}`,
    windowMs,
  )
  if (count > limit) {
    throw new CmsError(
      `Too many requests (${bucket}). Try again shortly.`,
      'RATE_LIMITED',
      {
        bucket,
        limit,
        windowMs,
        retryAfterSeconds: Math.ceil(windowMs / 1000),
      },
    )
  }
}
