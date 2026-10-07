/**
 * Pluggable authorization for `@tanstack/cms-core`.
 *
 * Apps plug in any auth provider (Better Auth, Google OAuth, Clerk, Lucia, or
 * a cookie-backed mock switcher for demos) via `defineCms({ auth })`:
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
 * For local demos and examples, `createMockAuth()` provides a ready-made
 * cookie-backed switcher with a modal `<dialog>` allowing you to toggle between
 * Unauthenticated, Customer, and Administrator personas at runtime.
 */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { useRouter } from '@tanstack/react-router'
import { getCmsConfig } from '../config'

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
   * Optional React component rendered in the header (`SiteShell` and
   * `AdminShell`) to display auth status, trigger sign-in, or switch personas.
   */
  HeaderControl?: React.ComponentType<{ session: CmsSession }>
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

interface CmsAuthContextValue {
  session: CmsSession
  setSession: (next: CmsSession) => void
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
  children: React.ReactNode
}) {
  const [session, setSession] = useState<CmsSession>(initialSession)

  useEffect(() => {
    setSession(initialSession)
  }, [initialSession])

  return (
    <CmsAuthContext.Provider value={{ session, setSession }}>
      {children}
    </CmsAuthContext.Provider>
  )
}

/**
 * Read the current user's authentication and authorization status from any
 * client or SSR component.
 */
export function useCmsAuth(): CmsSession & {
  setSession: (next: CmsSession) => void
} {
  const { session, setSession } = useContext(CmsAuthContext)
  return {
    ...session,
    setSession,
  }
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
  const Control = auth.HeaderControl
  return <Control session={session} />
}

// --- Built-in Mock / Demo Auth Switcher ------------------------------------

export type MockRoleKey = 'unauthenticated' | 'customer' | 'admin'

export interface MockPersona {
  key: MockRoleKey
  label: string
  badge: string
  description: string
  session: CmsSession
}

export const DEFAULT_MOCK_PERSONAS: Array<MockPersona> = [
  {
    key: 'unauthenticated',
    label: 'Unauthenticated',
    badge: 'Guest',
    description:
      'Not signed in. Can browse published content, cannot access admin routes or AI editing tools.',
    session: {
      isAuthenticated: false,
      isAdmin: false,
      user: null,
    },
  },
  {
    key: 'customer',
    label: 'Customer',
    badge: 'Customer',
    description:
      'Signed in as Alex Rivera (customer). Authenticated user, but not an administrator — admin routes and mutations are blocked.',
    session: {
      isAuthenticated: true,
      isAdmin: false,
      user: {
        id: 'customer-1',
        name: 'Alex Rivera',
        email: 'alex@example.com',
        role: 'customer',
        isAdmin: false,
      },
    },
  },
  {
    key: 'admin',
    label: 'Administrator',
    badge: 'Admin',
    description:
      'Signed in as Jane Doe (admin). Full access to the CMS admin, on-page AI agent, and review queue.',
    session: {
      isAuthenticated: true,
      isAdmin: true,
      user: {
        id: 'admin-1',
        name: 'Jane Doe',
        email: 'jane@example.com',
        role: 'admin',
        isAdmin: true,
      },
    },
  },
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
  if (session.isAdmin) {
    return (
      personas.find((p) => p.session.isAdmin) ??
      personas[personas.length - 1] ??
      fallback
    )
  }
  return (
    personas.find((p) => p.session.isAuthenticated && !p.session.isAdmin) ??
    fallback
  )
}

export interface CreateMockAuthOptions {
  /** Default role when no cookie is set yet. Defaults to `'admin'`. */
  defaultRole?: MockRoleKey
  /** Cookie name used to persist the chosen persona. Defaults to `'cms_mock_role'`. */
  cookieName?: string
  /** Custom persona list (defaults to Unauthenticated, Customer, Admin). */
  personas?: Array<MockPersona>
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
      : session.isAuthenticated
        ? 'bg-sky-500'
        : 'bg-neutral-400'

    const badgeText = session.isAdmin
      ? `Admin · ${session.user?.name ?? 'Admin'}`
      : session.isAuthenticated
        ? `Customer · ${session.user?.name ?? 'User'}`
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
          <span className="text-neutral-400">▾</span>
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
                  className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
                >
                  ✕
                </button>
              </form>
            </div>

            <div className="mt-4 space-y-2.5">
              {personas.map((persona) => {
                const isSelected = active.key === persona.key
                const pillColor = persona.session.isAdmin
                  ? 'bg-emerald-100 text-emerald-800'
                  : persona.session.isAuthenticated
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
                        isAdmin:{' '}
                        <strong className="text-neutral-800">
                          {String(persona.session.isAdmin)}
                        </strong>
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="mt-4 rounded-lg bg-neutral-900 p-3 font-mono text-[11px] text-neutral-200">
              <div className="mb-1 text-[10px] uppercase tracking-wider text-neutral-400">
                Current useCmsAuth() state
              </div>
              <pre className="overflow-x-auto">
                {JSON.stringify(
                  {
                    isAuthenticated: session.isAuthenticated,
                    isAdmin: session.isAdmin,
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
