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
  isAdmin: boolean
  user: CmsUser | null
  ai?: CmsAiCapabilities
}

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
  }) => CmsSession | CmsUser | null | Promise<CmsSession | CmsUser | null>

  /**
   * Optional component rendered in the header (`SiteShell` and `AdminShell`)
   * to display auth status, trigger sign-in, or switch personas.
   */
  HeaderControl?: ComponentType<{ session: CmsSession }>
}

/**
 * Default session used when an app does not configure `auth` in `defineCms`.
 * Keeps unconfigured examples open in admin mode out of the box.
 */
export const DEFAULT_UNCONFIGURED_SESSION: CmsSession = {
  isAuthenticated: true,
  isAdmin: true,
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
  user: null,
  ai: {
    text: false,
    image: false,
  },
}

/** Normalize a `CmsSession | CmsUser | null | undefined` into a `CmsSession`. */
export function normalizeSession(
  input: CmsSession | CmsUser | null | undefined,
): CmsSession {
  if (!input) return UNAUTHENTICATED_SESSION
  if ('isAuthenticated' in input) {
    const isAuthenticated = Boolean(input.isAuthenticated)
    const isAdmin = isAuthenticated && Boolean(input.isAdmin)
    return {
      isAuthenticated,
      isAdmin,
      user: isAuthenticated ? (input.user ?? null) : null,
      ai: input.ai,
    }
  }
  const isAdmin = Boolean(input.isAdmin ?? input.role === 'admin')
  return {
    isAuthenticated: true,
    isAdmin,
    user: { ...input, isAdmin },
  }
}
