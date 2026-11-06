/**
 * Server-side session resolution and authorization.
 *
 * A request is authenticated, in order, by:
 * 1. a CMS API key (`Authorization: Bearer tscms_…` or `x-cms-api-key`),
 *    stored hashed and optionally scoped to collections;
 * 2. the app's `defineCms({ auth })` provider;
 * 3. with no provider: a local admin when `NODE_ENV` is `development` or
 *    `test` (or with `defineCms({ dev: true })`), otherwise nobody.
 *
 * Every transport resolves the session once, enforces the operation's
 * declared permission, and passes the session (or an access context built
 * from it) explicitly to whatever it calls. Nothing reads it ambiently.
 *
 * Server-only.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto'
import { cmsLogger, getCmsConfig, registerAsyncConfigStorage } from '../config'
import type { ResolvedCmsConfig } from '../config'
import { CmsError } from '../errors'
import { requireStorageCapability } from '../storage/capabilities'
import { API_KEY_PREFIX, rateLimit } from './security'
import { canAccessCollection, hasPermission } from '../lib/access'
import {
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
  normalizeSession,
} from '../lib/auth'
import { getStorage } from './storage'
import { resolveUserRole } from './user-roles'
import type { CollectionAction, Permission } from '../lib/access'
import type { CmsSession } from '../lib/auth'
import type { ApiKeyRecord } from '../storage/types'

export { API_KEY_PREFIX }

/**
 * Record a non-document admin action (API-key create/revoke, settings
 * changes, …) in the audit trail. These entries carry `action`/`target`
 * instead of the doc-centric `collection`/`docId`/`decision`. Never pass a
 * secret as `target` — log an identifier or prefix only. The actor defaults
 * to `session`'s user.
 */
export async function recordAdminAudit(args: {
  action: string
  target?: string
  actor?: string
  session?: CmsSession
}): Promise<void> {
  const session = args.session
  const actor =
    args.actor ?? session?.user?.name ?? session?.user?.id ?? 'human'
  await (
    await getStorage()
  ).insertAudit({
    id: randomUUID(),
    actor,
    at: new Date().toISOString(),
    action: args.action,
    ...(args.target !== undefined ? { target: args.target } : {}),
  })
}

const configContext = new AsyncLocalStorage<ResolvedCmsConfig>()
registerAsyncConfigStorage({
  getStore: () => configContext.getStore(),
  run: (config, fn) => configContext.run(config, fn),
})

/**
 * Run `fn` with `config` (already built) scoped for `getCmsConfig()` across
 * its async continuations.
 *
 * @internal
 */
export function runInConfigScope<T>(config: ResolvedCmsConfig, fn: () => T): T {
  return configContext.run(config, fn)
}

const sessionCache = new WeakMap<
  Request,
  WeakMap<ResolvedCmsConfig, Promise<CmsSession>>
>()
let warnedInsecure = false
let warnedDev = false

/**
 * Whether an app without `auth` runs as a local admin: `defineCms({ dev })`
 * when set, else only when `NODE_ENV` says development or test. An unset
 * `NODE_ENV` (a production server started without it) is not development.
 */
export function isDevAuth(): boolean {
  const config = getCmsConfig()
  if (config.dev !== undefined) return config.dev
  const env = process.env.NODE_ENV
  return env === 'development' || env === 'test'
}

function unconfiguredSession(): CmsSession {
  if (isDevAuth()) {
    if (!warnedDev && process.env.NODE_ENV !== 'test') {
      warnedDev = true
      cmsLogger().warn(
        '[tanstack-cms] No `auth` configured: every request is a local admin (development mode).',
      )
    }
    return DEFAULT_UNCONFIGURED_SESSION
  }
  if (!warnedInsecure) {
    warnedInsecure = true
    cmsLogger().warn(
      '[tanstack-cms] No `auth` configured outside development: admin access is disabled. ' +
        'Pass defineCms({ auth }) (or `dev: true` for a demo).',
    )
  }
  return UNAUTHENTICATED_SESSION
}

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

function presentedApiKey(request: Request): string | null {
  const header = request.headers.get('authorization') ?? ''
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const key = bearer || request.headers.get('x-cms-api-key')?.trim() || ''
  return key.startsWith(API_KEY_PREFIX) ? key : null
}

const LAST_USED_RESOLUTION_MS = 60_000

async function sessionFromApiKey(
  key: string,
  request: Request,
): Promise<CmsSession> {
  const storage = requireStorageCapability(await getStorage(), 'apiKeys')
  const record = await storage.getApiKeyByHash(hashKey(key))
  if (!record || record.revokedAt) {
    await rateLimit('auth', request)
    return UNAUTHENTICATED_SESSION
  }
  const now = Date.now()
  if (
    !record.lastUsedAt ||
    now - Date.parse(record.lastUsedAt) > LAST_USED_RESOLUTION_MS
  ) {
    await storage
      .putApiKey({ ...record, lastUsedAt: new Date(now).toISOString() })
      .catch(() => {})
  }
  return normalizeSession({
    isAuthenticated: true,
    isAdmin: false,
    role: record.role,
    user: { id: `apikey:${record.id}`, name: record.name, role: record.role },
    scope: {
      apiKeyId: record.id,
      ...(record.collections ? { collections: record.collections } : {}),
    },
  })
}

/**
 * When `auth.roleMapping` is enabled, consult the stored user→role mapping.
 * `'override'` always prefers the mapping; `true`/`'fallback'` only fill in a
 * role when the provider left the session without one. The resolved role runs
 * back through `normalizeSession` so unknown roles still fall through to
 * `defaultRole` and permissions stay in sync.
 */
async function applyRoleMapping(
  session: CmsSession,
  mode: boolean | 'fallback' | 'override',
): Promise<CmsSession> {
  if (!session.isAuthenticated || !session.user) return session
  if (mode !== 'override' && session.role) return session
  const resolved = await resolveUserRole(session.user).catch((error) => {
    cmsLogger().error('[tanstack-cms] user role mapping lookup failed:', error)
    return null
  })
  if (!resolved) return session
  // Preserve any provider-supplied scope (e.g. an API key) by merging, with
  // the mapping's collection scope taking precedence when present.
  const scope = resolved.scope ?? session.scope
  return normalizeSession({
    isAuthenticated: true,
    isAdmin: false,
    role: resolved.role,
    user: {
      ...session.user,
      role: resolved.role,
      isAdmin: resolved.role === 'admin',
    },
    ...(scope ? { scope } : {}),
    ...(session.ai ? { ai: session.ai } : {}),
  })
}

async function computeSession(
  request: Request | undefined,
): Promise<CmsSession> {
  if (request) {
    const key = presentedApiKey(request)
    if (key) return sessionFromApiKey(key, request)
  }
  const { auth } = getCmsConfig()
  if (!auth) return unconfiguredSession()
  const result = await auth.getUser({
    request: request ?? new Request('http://localhost/'),
  })
  const session = normalizeSession(result)
  if (auth.roleMapping) return applyRoleMapping(session, auth.roleMapping)
  return session
}

/**
 * Resolve the `CmsSession` for a request. Memoized per Request object.
 * Without a request, the auth provider sees an empty request, or (with no
 * provider) the dev/test local admin applies. `fresh` bypasses memoization
 * for long-lived event streams.
 */
export function resolveSession(
  request?: Request,
  options?: { fresh?: boolean },
): Promise<CmsSession> {
  if (request && options?.fresh) return computeSession(request)
  if (!request) return computeSession(undefined)
  const config = getCmsConfig()
  let sessions = sessionCache.get(request)
  if (!sessions) {
    sessions = new WeakMap()
    sessionCache.set(request, sessions)
  }
  let cached = sessions.get(config)
  if (!cached) {
    cached = computeSession(request)
    sessions.set(config, cached)
  }
  return cached
}

function deny(session: CmsSession, what: string): never {
  if (!session.isAuthenticated) {
    throw new CmsError('Unauthorized: authentication required.', 'UNAUTHORIZED')
  }
  throw new CmsError(`Forbidden: ${what}.`, 'FORBIDDEN')
}

type SessionSource = Request | CmsSession | undefined

async function sessionOf(source: SessionSource): Promise<CmsSession> {
  if (source && !(source instanceof Request)) return source
  return resolveSession(source)
}

/** Throw unless the session holds `permission`. */
export async function requirePermission(
  permission: Permission,
  source?: SessionSource,
): Promise<CmsSession> {
  const session = await sessionOf(source)
  if (!hasPermission(session, permission))
    deny(session, `requires ${permission}`)
  return session
}

/** Throw unless the session may perform `action` on `collection`. */
export function assertCollectionAccess(
  session: CmsSession,
  collectionName: string,
  action: CollectionAction,
  doc?: Record<string, unknown> | null,
): void {
  const collection = getCmsConfig().collections[collectionName]
  if (!canAccessCollection(session, collection, action, doc)) {
    deny(session, `cannot ${action} ${collectionName}`)
  }
}

/** Throw if the current request is not authenticated. */
export async function requireAuthenticated(
  source?: SessionSource,
): Promise<CmsSession> {
  const session = await sessionOf(source)
  if (!session.isAuthenticated) deny(session, 'authentication required')
  return session
}

/** Throw if the current request is not an administrator. */
export async function requireAdmin(
  source?: SessionSource,
): Promise<CmsSession> {
  const session = await sessionOf(source)
  if (!session.isAdmin) deny(session, 'administrator access required')
  return session
}

/** Throw unless the session can edit content (`content.write`). */
export async function requireEditor(
  source?: SessionSource,
): Promise<CmsSession> {
  return requirePermission('content.write', source)
}

// ---- API keys -----------------------------------------------------------

export interface CreateApiKeyInput {
  name: string
  role: string
  /** Limit the key to these collections. */
  collections?: Array<string>
}

export type ApiKeySummary = Omit<ApiKeyRecord, 'hash'>

function summarize({ hash: _hash, ...rest }: ApiKeyRecord): ApiKeySummary {
  return rest
}

/**
 * Create a key. The plaintext `key` is returned once and never stored.
 * `session` is recorded as the audit actor.
 */
export async function createApiKey(
  input: CreateApiKeyInput,
  options?: { session?: CmsSession },
): Promise<{ key: string; record: ApiKeySummary }> {
  const name = input.name.trim()
  if (!name)
    throw new CmsError('API key name is required.', 'VALIDATION_FAILED')
  const probe = normalizeSession({
    isAuthenticated: true,
    isAdmin: false,
    role: input.role,
    user: { id: 'probe' },
  })
  if (!probe.role) {
    throw new CmsError(`Unknown role: ${input.role}`, 'VALIDATION_FAILED')
  }
  const known = getCmsConfig().collections
  for (const c of input.collections ?? []) {
    if (!known[c])
      throw new CmsError(`Unknown collection: ${c}`, 'VALIDATION_FAILED')
  }
  const key = `${API_KEY_PREFIX}${randomBytes(24).toString('base64url')}`
  const record: ApiKeyRecord = {
    id: randomUUID(),
    name: name.slice(0, 100),
    prefix: key.slice(0, API_KEY_PREFIX.length + 6),
    hash: hashKey(key),
    role: probe.role,
    ...(input.collections?.length ? { collections: input.collections } : {}),
    createdAt: new Date().toISOString(),
  }
  const storage = requireStorageCapability(await getStorage(), 'apiKeys')
  await storage.putApiKey(record)
  await recordAdminAudit({
    action: 'apikey.create',
    target: `${record.name} (${record.prefix}…)`,
    session: options?.session,
  })
  return { key, record: summarize(record) }
}

export async function listApiKeys(): Promise<Array<ApiKeySummary>> {
  const storage = requireStorageCapability(await getStorage(), 'apiKeys')
  return (await storage.listApiKeys()).map(summarize)
}

/** Revoke a key; `session` is recorded as the audit actor. */
export async function revokeApiKey(
  id: string,
  options?: { session?: CmsSession },
): Promise<boolean> {
  const storage = requireStorageCapability(await getStorage(), 'apiKeys')
  const record = (await storage.listApiKeys()).find((k) => k.id === id)
  if (!record) return false
  if (!record.revokedAt) {
    await storage.putApiKey({ ...record, revokedAt: new Date().toISOString() })
    await recordAdminAudit({
      action: 'apikey.revoke',
      target: `${record.name} (${record.prefix}…)`,
      session: options?.session,
    })
  }
  return true
}

// ---- MCP ----------------------------------------------------------------

/** Constant-time compare that doesn't leak the expected length. */
function safeEqual(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

/** MCP clients when `mcp.requireAuth: false`: read + stage writes, nothing more. */
const OPEN_MCP_SESSION: CmsSession = {
  isAuthenticated: true,
  isAdmin: false,
  role: 'author',
  permissions: ['content.read', 'content.write', 'agent.use'],
  user: { id: 'mcp:anonymous', name: 'Anonymous MCP client', role: 'author' },
}

const AGENT_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

/**
 * Bind the agent identity to the authenticated credential — the MCP key's
 * `label` when it is a valid agent slug. The identity is never taken from a
 * self-asserted request header (D3: review-queue attribution must be
 * trustworthy by construction).
 */
function bindCredentialAgent(
  session: CmsSession,
  label?: string,
): CmsSession {
  return label && AGENT_SLUG_RE.test(label)
    ? { ...session, agent: label }
    : session
}

/**
 * Authorize an `/api/mcp` request. Allowed: a CMS API key or a session with
 * `agent.use`; the shared `mcp.apiKey` / `CMS_MCP_API_KEY` (acting as
 * `mcp.apiKeyRole`, default `author`); any configured `mcp.keys` entry; or
 * anyone when `mcp.requireAuth` is explicitly `false`.
 */
export async function verifyMcpAccess(
  request: Request,
): Promise<{ allowed: boolean; reason?: string; session?: CmsSession }> {
  const mcpCfg = getCmsConfig().mcp
  const sharedKey = mcpCfg?.apiKey ?? process.env.CMS_MCP_API_KEY
  const configuredKeys: Array<{
    key: string
    role: string
    label?: string
  }> = []
  if (sharedKey) {
    configuredKeys.push({
      key: sharedKey,
      role: mcpCfg?.apiKeyRole ?? 'author',
      label: 'MCP (shared key)',
    })
  }
  for (const entry of mcpCfg?.keys ?? []) {
    const resolved = typeof entry.key === 'function' ? entry.key() : entry.key
    if (resolved) {
      configuredKeys.push({
        key: resolved,
        role: entry.role,
        label: entry.label,
      })
    }
  }
  if (configuredKeys.length > 0) {
    const header = request.headers.get('authorization') ?? ''
    const presented =
      (header.startsWith('Bearer ') ? header.slice(7).trim() : '') ||
      request.headers.get('x-cms-api-key')?.trim() ||
      ''
    if (presented && !presented.startsWith(API_KEY_PREFIX)) {
      const matched = configuredKeys.find((entry) =>
        safeEqual(presented, entry.key),
      )
      // A presented-but-invalid MCP credential fails closed — it must not fall
      // through to session resolution (D3: no self-asserted identity source).
      if (!matched) {
        await rateLimit('auth', request)
        return {
          allowed: false,
          reason: 'Unauthorized: the presented MCP credential is not recognized.',
        }
      }
      const role = matched.role
      const session = normalizeSession({
        isAuthenticated: true,
        isAdmin: role === 'admin',
        role,
        user: {
          id: `mcp:${matched.label ?? role}`,
          name: matched.label ?? `MCP (${role})`,
          role,
        },
      })
      if (!hasPermission(session, 'agent.use')) {
        return {
          allowed: false,
          reason: `Forbidden: the MCP key's role "${role}" lacks agent.use.`,
        }
      }
      // Agent identity is bound to the credential (the key's label), never to a
      // self-asserted request header.
      return { allowed: true, session: bindCredentialAgent(session, matched.label) }
    }
  }
  const session = await resolveSession(request)
  if (hasPermission(session, 'agent.use')) {
    // Acting on behest of the resolved identity (a signed-in user or CMS API
    // key); attribution follows that identity, not a request header.
    return { allowed: true, session }
  }
  if (mcpCfg?.requireAuth === false) {
    return { allowed: true, session: OPEN_MCP_SESSION }
  }
  return {
    allowed: false,
    reason: session.isAuthenticated
      ? 'Forbidden: MCP access requires the agent.use permission.'
      : 'Unauthorized: MCP requires a CMS API key (Authorization: Bearer tscms_…) or a signed-in session.',
  }
}
