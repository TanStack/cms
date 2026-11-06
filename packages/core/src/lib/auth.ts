/**
 * Framework-agnostic authorization contract for `@tanstack/cms-core`.
 *
 * Apps plug in any auth provider (Better Auth, Google OAuth, Clerk, Lucia, or
 * a mock switcher for demos — see `@tanstack/cms-ui-react`) via
 * `defineCms({ auth })`:
 *
 * ```ts
 * // Example: Better Auth
 * defineCms({
 *   collections,
 *   blockTypes,
 *   auth: {
 *     getUser: async ({ request }) => {
 *       const session = await betterAuth.api.getSession({ headers: request.headers })
 *       if (!session?.user) return null
 *       return {
 *         id: session.user.id,
 *         name: session.user.name,
 *         email: session.user.email,
 *         role: session.user.role,
 *         isAdmin: session.user.role === 'admin',
 *       }
 *     },
 *   },
 * })
 * ```
 *
 * No React here — UI bindings (context, hooks, header controls) live in
 * `@tanstack/cms-ui-react`.
 */
import { getCmsConfig } from '../config'
import { ROLE_PERMISSIONS, permissionsForRole } from './access'
import type { Permission } from './access'

export interface CmsUser {
  id: string
  name?: string
  email?: string
  role?: string
  isAdmin?: boolean
}

export interface CmsAiCapabilities {
  text: boolean
  image: boolean
}

export interface CmsSession {
  isAuthenticated: boolean
  /** Shorthand for `role === 'admin'`. */
  isAdmin: boolean
  user: CmsUser | null
  /** CMS role (`viewer`, `author`, `editor`, `admin`, or a custom role); null for no CMS access. */
  role: string | null
  /** Effective permissions for `role`. */
  permissions: Array<Permission>
  /** Narrowed access, e.g. an API key limited to some collections. */
  scope?: CmsSessionScope
  ai?: CmsAiCapabilities
  /**
   * Optional agent identifier, appended to the actor (`mcp:<agent>`). Bound to
   * the authenticated credential (e.g. an `/api/mcp` key's label), never to a
   * self-asserted request header — attribution must be trustworthy (D3).
   */
  agent?: string
}

export interface CmsSessionScope {
  collections?: Array<string>
  apiKeyId?: string
}

/** What `auth.getUser` may return: a session without the derived fields. */
export type CmsSessionInput = Omit<CmsSession, 'role' | 'permissions'> &
  Partial<Pick<CmsSession, 'role' | 'permissions'>>

/**
 * Structural component type — deliberately not React's. Any framework's
 * component (a callable taking props) satisfies this; the UI packages narrow
 * it to their framework.
 */
export interface ComponentType<P = Record<string, never>> {
  (props: P): unknown
}

export interface CmsAuthConfig {
  /**
   * Resolve the current user or session from the incoming HTTP Request.
   *
   * Can return a `CmsSession`, a `CmsUser | null` (shorthand), or a Promise of
   * either. Returning `null` indicates an unauthenticated visitor.
   */
  getUser: (ctx: {
    request: Request
  }) =>
    | CmsSessionInput
    | CmsUser
    | null
    | Promise<CmsSessionInput | CmsUser | null>

  /**
   * Role for authenticated users whose `role` isn't a CMS role (built-in or
   * from `defineCms({ roles })`). Default: none — they get no CMS access.
   */
  defaultRole?: string

  /**
   * Opt in to the stored user→role mapping (`settings` → Access). Identity
   * still comes from `getUser`; when enabled, the CMS looks a user up in the
   * mapping table (by `user.id`, then `user.email`) and assigns the stored
   * role + collection scope. `'override'` always prefers the mapping over the
   * role the provider declared; `true` (or `'fallback'`) only consults the
   * mapping when the provider left the user without a CMS role. Server-only:
   * the lookup needs storage, so it has no effect on the client. Default: off.
   */
  roleMapping?: boolean | 'fallback' | 'override'

  /**
   * Optional component rendered in the header (`SiteShell` and `AdminShell`)
   * to display auth status, trigger sign-in, or switch personas.
   */
  HeaderControl?: ComponentType<{ session: CmsSession }>
}

/**
 * Session used when an app does not configure `auth` and is not running in
 * production (or opts in with `defineCms({ dev: true })`): a local admin so
 * examples work out of the box.
 */
export const DEFAULT_UNCONFIGURED_SESSION: CmsSession = {
  isAuthenticated: true,
  isAdmin: true,
  role: 'admin',
  permissions: [...ROLE_PERMISSIONS.admin],
  user: {
    id: 'admin',
    name: 'Admin',
    role: 'admin',
    isAdmin: true,
  },
  ai: {
    text: false,
    image: false,
  },
}

export const UNAUTHENTICATED_SESSION: CmsSession = {
  isAuthenticated: false,
  isAdmin: false,
  role: null,
  permissions: [],
  user: null,
  ai: {
    text: false,
    image: false,
  },
}

function registeredConfig(): {
  roles?: Record<string, ReadonlyArray<Permission>>
  defaultRole?: string
} {
  try {
    const config = getCmsConfig()
    return { roles: config.roles, defaultRole: config.auth?.defaultRole }
  } catch {
    return {}
  }
}

function isKnownRole(
  role: string,
  roles?: Record<string, ReadonlyArray<Permission>>,
): boolean {
  return role in ROLE_PERMISSIONS || Boolean(roles && role in roles)
}

/**
 * Normalize what `auth.getUser` returned into a `CmsSession`, deriving the
 * CMS role (`isAdmin: true` implies `admin`) and its permissions.
 */
export function normalizeSession(
  input: CmsSessionInput | CmsSession | CmsUser | null | undefined,
): CmsSession {
  if (!input) return UNAUTHENTICATED_SESSION
  const { roles, defaultRole } = registeredConfig()
  let isAuthenticated: boolean
  let user: CmsUser | null
  let declaredRole: string | null | undefined
  let declaredAdmin: boolean
  let scope: CmsSessionScope | undefined
  let ai: CmsAiCapabilities | undefined
  let agent: string | undefined
  if ('isAuthenticated' in input) {
    isAuthenticated = Boolean(input.isAuthenticated)
    user = isAuthenticated ? (input.user ?? null) : null
    declaredRole = input.role ?? input.user?.role
    declaredAdmin = Boolean(input.isAdmin || input.user?.isAdmin)
    scope = input.scope
    ai = input.ai
    agent = input.agent
  } else {
    isAuthenticated = true
    user = input
    declaredRole = input.role
    declaredAdmin = Boolean(input.isAdmin)
  }
  if (!isAuthenticated) return { ...UNAUTHENTICATED_SESSION, ai }

  let role: string | null = declaredAdmin ? 'admin' : (declaredRole ?? null)
  if (role && !isKnownRole(role, roles)) role = null
  role ??= defaultRole && isKnownRole(defaultRole, roles) ? defaultRole : null
  const permissions = permissionsForRole(role, roles)
  const isAdmin = role === 'admin'
  return {
    isAuthenticated,
    isAdmin,
    role,
    permissions,
    user: user ? { ...user, isAdmin } : null,
    ...(scope ? { scope } : {}),
    ...(ai ? { ai } : {}),
    ...(agent ? { agent } : {}),
  }
}
