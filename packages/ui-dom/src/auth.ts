/**
 * CMS authorization bindings for `@tanstack/cms-ui-dom`.
 *
 * Provides reactive `$store`-compatible auth stores (`createCmsAuthStore`),
 * Svelte-style context helpers (`setCmsAuthContext` / `getCmsAuthContext`),
 * derived permission stores (`useCan`, `useCmsAi`), and the cookie-backed
 * mock auth switcher (`createMockAuth`). The `{ subscribe }` contract works
 * with Svelte's `$store` auto-subscription and with plain DOM consumers alike.
 */
import {
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
  canWithSession,
  createCmsAuthStore,
  normalizeSession,
  DEFAULT_MOCK_PERSONAS,
  resolveMockPersona,
  createMockAuthConfig,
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
  MockRoleKey,
  MockPersona,
  CreateMockAuthOptions,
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

// Re-export mock-auth types/values from core so the public index surface
// (`packages/ui-dom/src/index.ts`) compiles unchanged.
export { DEFAULT_MOCK_PERSONAS } from '@tanstack/cms-core'
export type {
  MockRoleKey,
  MockPersona,
  CreateMockAuthOptions,
} from '@tanstack/cms-core'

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
 *
 * CANONICAL production behavior: warn ONCE then return UNAUTHENTICATED_SESSION.
 * NEVER throws at construction (adopted from the React implementation).
 */
export function createMockAuth(
  options: CreateMockAuthOptions = {},
): MockAuthController {
  const cookieName = options.cookieName ?? 'cms_mock_role'
  const personas = options.personas ?? DEFAULT_MOCK_PERSONAS
  const defaultRole: MockRoleKey = options.defaultRole ?? 'admin'

  const resolvePersona = (key: string | null | undefined): MockPersona =>
    resolveMockPersona(key, personas, defaultRole)

  return {
    personas,
    cookieName,
    defaultRole,
    resolvePersona,
    getUser: createMockAuthConfig(options).getUser,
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
