/**
 * Framework-agnostic mock / demo auth switcher for `@tanstack/cms-core`.
 *
 * Shared by `@tanstack/cms-ui-react` and `@tanstack/cms-ui-dom`.
 * Framework-specific wrappers (React `HeaderControl`, Svelte `selectPersona`)
 * live in their respective packages; this module contains only the headless,
 * transport-agnostic pieces.
 *
 * CANONICAL production behavior: warn ONCE then return UNAUTHENTICATED_SESSION.
 * NEVER throw at construction (throwing breaks SSR module load).
 */
import { isDemoMode } from '../config'
import { UNAUTHENTICATED_SESSION, normalizeSession } from './auth'
import type { CmsAuthConfig, CmsSession, CmsSessionInput } from './auth'

export type MockRoleKey =
  | 'unauthenticated'
  | 'customer'
  | 'viewer'
  | 'author'
  | 'editor'
  | 'admin'

export interface MockPersona {
  key: MockRoleKey
  label: string
  badge: string
  description: string
  session: CmsSessionInput
}

export interface CreateMockAuthOptions {
  /** Default role when no cookie is set yet. Defaults to `'admin'`. */
  defaultRole?: MockRoleKey
  /** Cookie name used to persist the chosen persona. Defaults to `'cms_mock_role'`. */
  cookieName?: string
  /** Custom persona list (defaults to guest, customer, and the four CMS roles). */
  personas?: Array<MockPersona>
  /** Mock auth lets anyone pick any persona, so it signs no one in when
   * `NODE_ENV === 'production'` unless this is set (e.g. a public demo). */
  allowInProduction?: boolean
}

function definePersona(
  key: MockRoleKey,
  label: string,
  name: string,
  description: string,
): MockPersona {
  return {
    key,
    label,
    badge: label,
    description,
    session: {
      isAuthenticated: true,
      isAdmin: key === 'admin',
      user: {
        id: `${key}-1`,
        name,
        email: `${name.split(' ')[0]?.toLowerCase()}@example.com`,
        role: key,
      },
    },
  }
}

export const DEFAULT_MOCK_PERSONAS: Array<MockPersona> = [
  {
    key: 'unauthenticated',
    label: 'Unauthenticated',
    badge: 'Guest',
    description:
      'Not signed in. Can browse published content, cannot access admin routes or AI editing tools.',
    session: { isAuthenticated: false, isAdmin: false, user: null },
  },
  {
    key: 'customer',
    label: 'Customer',
    badge: 'Customer',
    description:
      'Signed in as Alex Rivera with no CMS role. Authenticated on the site, but every admin route and mutation is blocked.',
    session: {
      isAuthenticated: true,
      isAdmin: false,
      user: {
        id: 'customer-1',
        name: 'Alex Rivera',
        email: 'alex@example.com',
        role: 'customer',
      },
    },
  },
  definePersona(
    'viewer',
    'Viewer',
    'Sam Lee',
    'Read-only CMS access: browse the admin, drafts, and review queue. No edits.',
  ),
  definePersona(
    'author',
    'Author',
    'Priya Patel',
    'Writes and edits content and uses AI tools. Saves go to the review queue; cannot publish or delete.',
  ),
  definePersona(
    'editor',
    'Editor',
    'Marcus Chen',
    'Publishes, deletes, and approves or rejects staged changes.',
  ),
  definePersona(
    'admin',
    'Administrator',
    'Jane Doe',
    'Full access, including API keys and settings.',
  ),
]

export function parseCookie(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=')
    if (rawKey === name) {
      return decodeURIComponent(rest.join('='))
    }
  }
  return null
}

export function matchPersona(
  session: CmsSession,
  personas: Array<MockPersona>,
): MockPersona {
  const fallback: MockPersona = personas[0] ?? {
    key: 'unauthenticated',
    label: 'Unauthenticated',
    badge: 'Visitor',
    description: 'Not signed in.',
    session: UNAUTHENTICATED_SESSION,
  }
  if (!session.isAuthenticated) {
    return personas.find((p) => !p.session.isAuthenticated) ?? fallback
  }
  return (
    personas.find((p) => p.session.user?.id === session.user?.id) ??
    personas.find((p) => normalizeSession(p.session).role === session.role) ??
    fallback
  )
}

export function resolveMockPersona(
  key: string | null | undefined,
  personas: Array<MockPersona>,
  defaultRole: MockRoleKey,
): MockPersona {
  const byKey = new Map<string, MockPersona>(personas.map((p) => [p.key, p]))
  const unAuthFallback: MockPersona = {
    key: 'unauthenticated',
    label: 'Unauthenticated',
    badge: 'Guest',
    description: 'Not signed in.',
    session: UNAUTHENTICATED_SESSION,
  }
  return (
    byKey.get(key ?? '') ??
    byKey.get(defaultRole) ??
    personas[0] ??
    unAuthFallback
  )
}

let warnedMockAuth = false
function warnMockAuthDisabled() {
  if (warnedMockAuth) return
  warnedMockAuth = true
  console.warn(
    '[tanstack-cms] createMockAuth() is disabled in production; every request is unauthenticated. Configure real auth, or pass { allowInProduction: true } for a demo.',
  )
}

/** Headless mock-auth config (getUser only — no framework HeaderControl).
 * CANONICAL production behavior: warn ONCE then return UNAUTHENTICATED_SESSION.
 * NEVER throw (throwing at construction breaks SSR module load). */
export function createMockAuthConfig(
  options: CreateMockAuthOptions = {},
): Pick<CmsAuthConfig, 'getUser'> {
  const cookieName = options.cookieName ?? 'cms_mock_role'
  const defaultRole: MockRoleKey = options.defaultRole ?? 'admin'
  const personas = options.personas ?? DEFAULT_MOCK_PERSONAS

  return {
    getUser: ({ request }) => {
      // One gate, one precedence (D3): the mock persona switcher is active only
      // in demo mode (defineCms({ dev }) / NODE_ENV dev|test), unless the app
      // opts in with { allowInProduction }.
      if (!options.allowInProduction && !isDemoMode()) {
        warnMockAuthDisabled()
        return UNAUTHENTICATED_SESSION
      }
      const cookieHeader =
        request?.headers.get('cookie') ??
        (typeof document !== 'undefined' ? document.cookie : null)
      const key = parseCookie(cookieHeader, cookieName)
      return resolveMockPersona(key, personas, defaultRole).session
    },
  }
}
