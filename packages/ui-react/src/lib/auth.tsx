/**
 * React bindings for CMS authorization (`@tanstack/cms-ui-react`).
 *
 * Auth context, hooks, header slot, and the cookie-backed mock auth switcher
 * for demos. The framework-agnostic contract (session types, normalization,
 * `CmsAuthConfig`) lives in `@tanstack/cms-core` and is re-exported here for
 * convenience.
 */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import type { ComponentType, ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import {
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
  canAccessCollection,
  getCmsConfig,
  hasPermission,
  normalizeSession,
} from '@tanstack/cms-core'
import type {
  CmsAiCapabilities,
  CmsAuthConfig,
  CmsSession,
  CmsSessionInput,
  CollectionAction,
  Permission,
} from '@tanstack/cms-core'

// Re-export the framework-agnostic auth contract.
export {
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
  normalizeSession,
} from '@tanstack/cms-core'
export type {
  CmsAiCapabilities,
  CmsAuthConfig,
  CmsSession,
  CmsUser,
  Permission,
} from '@tanstack/cms-core'

interface CmsAuthContextValue {
  session: CmsSession
  setSession: (next: CmsSession | CmsSessionInput) => void
}

const CmsAuthContext = createContext<CmsAuthContextValue>({
  session: DEFAULT_UNCONFIGURED_SESSION,
  setSession: () => {},
})

export function CmsAuthProvider({
  initialSession,
  children,
}: {
  initialSession: CmsSession
  children: ReactNode
}) {
  const [session, setRawSession] = useState<CmsSession>(initialSession)

  useEffect(() => {
    setRawSession(initialSession)
  }, [initialSession])

  const setSession = (next: CmsSession | CmsSessionInput) =>
    setRawSession({ ...normalizeSession(next), ai: next.ai ?? session.ai })

  return (
    <CmsAuthContext.Provider value={{ session, setSession }}>
      {children}
    </CmsAuthContext.Provider>
  )
}

/**
 * The session the root route resolved in `beforeLoad`, for child loaders that
 * must skip calls the user may not make.
 */
export function routeSession(context: { session?: CmsSession }): CmsSession {
  return context.session ?? UNAUTHENTICATED_SESSION
}

/**
 * Read the current user's authentication and authorization status from any
 * client or SSR component.
 */
export function useCmsAuth(): CmsSession & {
  setSession: (next: CmsSession | CmsSessionInput) => void
} {
  const { session, setSession } = useContext(CmsAuthContext)
  return {
    ...session,
    setSession,
  }
}

/**
 * Whether the current session may do something: `useCan('content.write')`,
 * or scoped to a collection: `useCan('publish', 'post')`. UI gating only —
 * the server enforces the same rules.
 */
export function useCan(
  what: Permission | CollectionAction,
  collection?: string,
  doc?: Record<string, unknown> | null,
): boolean {
  const { session } = useContext(CmsAuthContext)
  if (collection !== undefined || !what.includes('.')) {
    let config
    try {
      config = getCmsConfig()
    } catch {
      return false
    }
    return canAccessCollection(
      session,
      collection ? config.collections[collection] : undefined,
      what as CollectionAction,
      doc,
    )
  }
  return hasPermission(session, what as Permission)
}

/**
 * Read the active AI capabilities (text LLM, image generation) configured on the server.
 */
export function useCmsAi(): CmsAiCapabilities {
  const { session } = useContext(CmsAuthContext)
  return session.ai ?? { text: false, image: false }
}

/**
 * Render the configured `auth.HeaderControl` (if present) in `SiteShell` or
 * `AdminShell`.
 */
export function AuthHeaderSlot() {
  const { session } = useContext(CmsAuthContext)
  const auth = getCmsConfig().auth
  if (!auth?.HeaderControl) return null
  // The core contract types HeaderControl structurally; narrow to React here.
  const Control = auth.HeaderControl as ComponentType<{
    session: CmsSession
  }>
  return <Control session={session} />
}

// --- Built-in Mock / Demo Auth Switcher ------------------------------------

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
    const [rawKey, ...rest] = part.trim().split('=')
    if (rawKey === name) {
      return decodeURIComponent(rest.join('='))
    }
  }
  return null
}

function matchPersona(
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

export interface CreateMockAuthOptions {
  /** Default role when no cookie is set yet. Defaults to `'admin'`. */
  defaultRole?: MockRoleKey
  /** Cookie name used to persist the chosen persona. Defaults to `'cms_mock_role'`. */
  cookieName?: string
  /** Custom persona list (defaults to guest, customer, and the four CMS roles). */
  personas?: Array<MockPersona>
  /**
   * Mock auth lets anyone pick any persona, so it signs no one in when
   * `NODE_ENV === 'production'` unless this is set (e.g. a public demo).
   */
  allowInProduction?: boolean
}

let warnedMockAuth = false
function warnMockAuthDisabled() {
  if (warnedMockAuth) return
  warnedMockAuth = true
  console.warn(
    '[tanstack-cms] createMockAuth() is disabled in production; every request is unauthenticated. Configure real auth, or pass { allowInProduction: true } for a demo.',
  )
}

/**
 * Create a pluggable demo `CmsAuthConfig` backed by a browser cookie and an
 * interactive modal `<dialog>` switcher in the header.
 */
export function createMockAuth(
  options: CreateMockAuthOptions = {},
): CmsAuthConfig {
  const cookieName = options.cookieName ?? 'cms_mock_role'
  const defaultRole = options.defaultRole ?? 'admin'
  const personas = options.personas ?? DEFAULT_MOCK_PERSONAS

  function MockAuthHeaderControl({ session }: { session: CmsSession }) {
    const router = useRouter()
    const { setSession } = useCmsAuth()
    const dialogRef = useRef<HTMLDialogElement>(null)
    const titleId = useId()
    const active = matchPersona(session, personas)

    // Fallback for browsers without declarative <dialog closedby="any"> support
    useEffect(() => {
      const dialog = dialogRef.current
      if (!dialog) return
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        const handleBackdropClick = (event: MouseEvent) => {
          if (event.target !== dialog) return
          const rect = dialog.getBoundingClientRect()
          const isDialogContent =
            rect.top <= event.clientY &&
            event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX &&
            event.clientX <= rect.left + rect.width
          if (isDialogContent) return
          dialog.close()
        }
        dialog.addEventListener('click', handleBackdropClick)
        return () => dialog.removeEventListener('click', handleBackdropClick)
      }
    }, [])

    async function selectPersona(persona: MockPersona) {
      document.cookie = `${cookieName}=${encodeURIComponent(persona.key)}; path=/; max-age=31536000; SameSite=Lax`
      setSession(persona.session)
      dialogRef.current?.close()
      await router.invalidate()
    }

    const dotClass = session.isAdmin
      ? 'bg-emerald-500'
      : session.role
        ? 'bg-indigo-500'
        : session.isAuthenticated
          ? 'bg-sky-500'
          : 'bg-neutral-400'

    const badgeText = session.isAuthenticated
      ? `${active.label} · ${session.user?.name ?? 'User'}`
      : 'Unauthenticated'

    return (
      <>
        <button
          type="button"
          onClick={() => dialogRef.current?.showModal()}
          className="inline-flex items-center gap-2 rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-700 shadow-2xs transition hover:border-neutral-300 hover:bg-neutral-50"
          title="Switch authentication persona"
        >
          <span className={`h-2 w-2 rounded-full ${dotClass}`} />
          <span>{badgeText}</span>
          <span className="text-neutral-500">▾</span>
        </button>

        <dialog
          ref={dialogRef}
          closedby="any"
          aria-labelledby={titleId}
          className="m-auto w-full max-w-md rounded-xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl"
        >
          <div className="p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id={titleId}
                  className="text-base font-semibold text-neutral-900"
                >
                  Switch Auth Persona
                </h2>
                <p className="mt-1 text-xs text-neutral-500">
                  Demo switcher backed by{' '}
                  <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px]">
                    defineCms(&#123; auth &#125;)
                  </code>
                  . Swap in Better Auth, Google OAuth, or any provider via{' '}
                  <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px]">
                    auth.getUser(request)
                  </code>
                  .
                </p>
              </div>
              <form method="dialog">
                <button
                  type="submit"
                  aria-label="Close dialog"
                  className="rounded-md p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700"
                >
                  ✕
                </button>
              </form>
            </div>

            <div className="mt-4 space-y-2.5">
              {personas.map((persona) => {
                const isSelected = active.key === persona.key
                const resolved = normalizeSession(persona.session)
                const pillColor = resolved.isAdmin
                  ? 'bg-emerald-100 text-emerald-800'
                  : resolved.role
                    ? 'bg-indigo-100 text-indigo-800'
                    : resolved.isAuthenticated
                      ? 'bg-sky-100 text-sky-800'
                      : 'bg-neutral-100 text-neutral-600'

                return (
                  <button
                    key={persona.key}
                    type="button"
                    onClick={() => void selectPersona(persona)}
                    className={`w-full rounded-lg border p-3 text-left transition ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/50 ring-1 ring-indigo-600'
                        : 'border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-neutral-900">
                        {persona.label}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${pillColor}`}
                      >
                        {persona.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-neutral-600">
                      {persona.description}
                    </p>
                    <div className="mt-2 flex gap-3 font-mono text-[11px] text-neutral-500">
                      <span>
                        isAuthenticated:{' '}
                        <strong className="text-neutral-800">
                          {String(persona.session.isAuthenticated)}
                        </strong>
                      </span>
                      <span>
                        role:{' '}
                        <strong className="text-neutral-800">
                          {resolved.role ?? 'none'}
                        </strong>
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="mt-4 rounded-lg bg-neutral-900 p-3 font-mono text-[11px] text-neutral-200">
              <div className="mb-1 text-[10px] uppercase tracking-wider text-neutral-500">
                Current useCmsAuth() state
              </div>
              <pre className="overflow-x-auto">
                {JSON.stringify(
                  {
                    isAuthenticated: session.isAuthenticated,
                    role: session.role,
                    permissions: session.permissions,
                    user: session.user,
                  },
                  null,
                  2,
                )}
              </pre>
            </div>
          </div>
        </dialog>
      </>
    )
  }

  return {
    getUser: ({ request }) => {
      if (
        !options.allowInProduction &&
        typeof process !== 'undefined' &&
        process.env.NODE_ENV === 'production'
      ) {
        warnMockAuthDisabled()
        return UNAUTHENTICATED_SESSION
      }
      const raw = parseCookie(request.headers.get('cookie'), cookieName)
      const found =
        personas.find((p) => p.key === raw) ??
        personas.find((p) => p.key === defaultRole) ??
        personas[0]
      return found ? found.session : UNAUTHENTICATED_SESSION
    },
    HeaderControl: MockAuthHeaderControl,
  }
}
