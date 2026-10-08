/**
 * The admin chrome — the editor, content agent, and review queue. This is the
 * CMS itself, so it keeps the neutral TanStack look across every app (only the
 * brand name follows the app's theme). The public-facing routes use SiteShell.
 */
import { Link } from '@tanstack/react-router'
import { getTheme } from '@tanstack/cms-core'
import { AuthHeaderSlot, useCmsAuth } from '../lib/auth'

function NavLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === '/content' }}
      className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 data-[status=active]:bg-neutral-900 data-[status=active]:text-white"
    >
      {children}
    </Link>
  )
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { name } = getTheme()
  const { isAuthenticated, isAdmin, user, ai } = useCmsAuth()
  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <div className="mx-auto max-w-5xl px-6 py-8">
        <header className="mb-8 flex items-center gap-4">
          <Link to="/content" className="text-xl font-bold tracking-tight">
            {name}
            <span className="ml-2 align-middle text-xs font-medium text-neutral-400">
              admin
            </span>
          </Link>
          {isAdmin && (
            <nav className="flex items-center gap-1">
              <NavLink to="/content">Content</NavLink>
              {ai?.text && <NavLink to="/agent">Content agent</NavLink>}
              <NavLink to="/review">Review queue</NavLink>
            </nav>
          )}
          <div className="ml-auto flex items-center gap-4">
            <AuthHeaderSlot />
            <Link
              to="/"
              className="text-sm font-medium text-neutral-500 hover:text-neutral-900"
            >
              View site ↗
            </Link>
          </div>
        </header>
        {isAdmin ? (
          children
        ) : (
          <div className="rounded-xl border border-amber-200 bg-white p-8 text-center shadow-2xs">
            <h2 className="text-lg font-semibold text-neutral-900">
              Administrator access required
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-neutral-600">
              {isAuthenticated
                ? `You are currently signed in as ${user?.name ?? 'a customer'} (${user?.role ?? 'non-admin'}), which does not have administrator permissions.`
                : 'You are currently unauthenticated. Please sign in with an administrator account to access the CMS admin.'}
            </p>
            <div className="mt-5 flex items-center justify-center gap-3">
              <Link
                to="/"
                className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
              >
                ← Back to public site
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
