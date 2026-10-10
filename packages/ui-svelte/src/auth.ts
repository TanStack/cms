/**
 * Svelte 5 bindings for CMS authorization (`@tanstack/cms-ui-svelte`).
 *
 * Provides reactive `$store`-compatible auth stores (`createCmsAuthStore`),
 * Svelte context helpers (`setCmsAuthContext` / `getCmsAuthContext`),
 * derived permission stores (`useCan`, `useCmsAi`), and the cookie-backed
 * mock auth switcher (`createMockAuth`) for Svelte apps.
 */
import {
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
  canWithSession,
  createCmsAuthStore,
  normalizeSession,
} from '@tanstack/cms-core'
import type {
  CmsAiCapabilities,
  CmsAuthConfig,
  CmsAuthStore,
  CmsSession,
  CmsSessionInput,
  CmsUser,
  CollectionAction,
  Permission,
} from '@tanstack/cms-core'

export {
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
  canWithSession,
  createCmsAuthStore,
  normalizeSession,
}
export type {
  CmsAiCapabilities,
  CmsAuthConfig,
  CmsAuthStore,
  CmsSession,
  CmsSessionInput,
  CmsUser,
  CollectionAction,
  Permission,
}

/** Standard Svelte-compatible readable store contract. */
export interface ReadableStore<T> {
  subscribe: (run: (value: T) => void) => () => void
}

const activeStore: CmsAuthStore = createCmsAuthStore(
  DEFAULT_UNCONFIGURED_SESSION,
)
let syncedFrom: CmsAuthStore | undefined
let stopSync: (() => void) | undefined

function clearAuthSync(): void {
  stopSync?.()
  stopSync = undefined
  syncedFrom = undefined
}

/**
 * Initialize or update the active CMS auth store in the current Svelte tree.
 * Returns the store so components can subscribe via `$auth`.
 * For SSR per-request isolation, create a scoped store via `createCmsAuthStore(session)`
 * and pass it to `useCmsAuth(store)` / `useCan(what, col, store)` / `useCmsAi(store)`.
 */
export function setCmsAuthContext(
  initial:
    | CmsSession
    | CmsSessionInput
    | CmsAuthStore = DEFAULT_UNCONFIGURED_SESSION,
): CmsAuthStore {
  if ('subscribe' in initial) {
    if (initial === activeStore) {
      clearAuthSync()
      return activeStore
    }
    if (syncedFrom !== initial) {
      clearAuthSync()
      syncedFrom = initial
      stopSync = initial.subscribe((s) => activeStore.setSession(s))
    }
    return activeStore
  }
  clearAuthSync()
  activeStore.setSession(initial)
  return activeStore
}

/** Retrieve the active `CmsAuthStore` from context. */
export function getCmsAuthContext(): CmsAuthStore {
  return activeStore
}

/**
 * Reactive Svelte store returning the current session plus `setSession` and `can`.
 * Works with Svelte 5 `$auth` auto-subscription or `.subscribe(...)`.
 */
export function useCmsAuth(
  store: CmsAuthStore = activeStore,
): CmsAuthStore & ReadableStore<CmsSession> {
  return store
}

/**
 * Derived Svelte store for permission checks (`$can` in Svelte templates).
 * Also exposes `.current` for synchronous checks in event handlers.
 */
export function useCan(
  what: Permission | CollectionAction,
  collection?: string,
  store: CmsAuthStore = activeStore,
): ReadableStore<boolean> & { readonly current: boolean } {
  return {
    subscribe(run) {
      return store.subscribe((session) => {
        run(canWithSession(session, what, collection))
      })
    },
    get current() {
      return store.can(what, collection)
    },
  }
}

/**
 * Derived Svelte store for AI capabilities (`$ai` in Svelte templates).
 */
export function useCmsAi(
  store: CmsAuthStore = activeStore,
): ReadableStore<CmsAiCapabilities> & { readonly current: CmsAiCapabilities } {
  return {
    subscribe(run) {
      return store.subscribe((session) => {
        run(session.ai ?? { text: false, image: false })
      })
    },
    get current() {
      return store.getAi()
    },
  }
}

// --- Built-in Mock / Demo Auth Switcher -------------------------------------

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

function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    const k = part.slice(0, eq).trim()
    if (k === name) {
      return decodeURIComponent(part.slice(eq + 1).trim())
    }
  }
  return null
}

export interface CreateMockAuthOptions {
  /** Role used when no cookie is set yet. Defaults to `'admin'`. */
  defaultRole?: MockRoleKey
  /** Cookie name. Defaults to `'cms_mock_role'`. */
  cookieName?: string
  /** Override the built-in persona list. */
  personas?: Array<MockPersona>
  /**
   * Mock auth lets anyone pick any persona, so it throws when
   * `NODE_ENV === 'production'` unless this is set (e.g. a public demo).
   */
  allowInProduction?: boolean
}

export interface MockAuthController extends CmsAuthConfig {
  personas: Array<MockPersona>
  cookieName: string
  defaultRole: MockRoleKey
  resolvePersona: (key: string | null | undefined) => MockPersona
  selectPersona: (key: MockRoleKey, store?: CmsAuthStore) => MockPersona
}

/**
 * Cookie-backed persona switcher for Svelte demos and local development.
 * Implements `CmsAuthConfig` for `defineCms({ auth: createMockAuth() })` and
 * provides `selectPersona()` to switch roles at runtime.
 */
export function createMockAuth(
  options: CreateMockAuthOptions = {},
): MockAuthController {
  if (
    !options.allowInProduction &&
    typeof process !== 'undefined' &&
    process.env.NODE_ENV === 'production'
  ) {
    throw new Error(
      '[tanstack-cms] createMockAuth() is disabled in production. Configure real auth, or pass { allowInProduction: true } for a demo.',
    )
  }
  const cookieName = options.cookieName ?? 'cms_mock_role'
  const personas = options.personas ?? DEFAULT_MOCK_PERSONAS
  const defaultRole: MockRoleKey = options.defaultRole ?? 'admin'
  const byKey = new Map<string, MockPersona>(personas.map((p) => [p.key, p]))
  const fallback: MockPersona = byKey.get(defaultRole) ??
    personas[personas.length - 1] ?? {
      key: 'unauthenticated',
      label: 'Unauthenticated',
      badge: 'Guest',
      description: 'Not signed in.',
      session: UNAUTHENTICATED_SESSION,
    }

  const resolvePersona = (key: string | null | undefined): MockPersona =>
    (key ? byKey.get(key) : undefined) ?? fallback

  return {
    personas,
    cookieName,
    defaultRole,
    resolvePersona,
    getUser: ({ request }) => {
      if (
        !options.allowInProduction &&
        typeof process !== 'undefined' &&
        process.env.NODE_ENV === 'production'
      ) {
        return UNAUTHENTICATED_SESSION
      }
      const cookieHeader =
        request?.headers.get('cookie') ??
        (typeof document !== 'undefined' ? document.cookie : null)
      const key = parseCookie(cookieHeader, cookieName)
      return resolvePersona(key).session
    },
    selectPersona: (key: MockRoleKey, store: CmsAuthStore = activeStore) => {
      const next = resolvePersona(key)
      if (typeof document !== 'undefined') {
        document.cookie = `${cookieName}=${encodeURIComponent(next.key)}; Path=/; Max-Age=31536000; SameSite=Lax`
      }
      store.setSession(normalizeSession(next.session))
      return next
    },
  }
}
