/**
 * The admin chrome — the editor, content agent, and review queue. This is the
 * CMS itself, so it keeps the neutral TanStack look across every app (only the
 * brand name follows the app's theme). The public-facing routes use SiteShell.
 */
import { Link } from '@tanstack/react-router'
import {
  adminPath,
  getTheme,
  hasPermission,
  pluginAdminNav,
} from '@tanstack/cms-core'
import { AuthHeaderSlot, useCan, useCmsAuth } from '../lib/auth'
import { adminT } from '../lib/i18n'

function NavLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === adminPath('/content') }}
      className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-indigo-500 data-[status=active]:bg-neutral-900 data-[status=active]:text-white"
    >
      {children}
    </Link>
  )
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { name } = getTheme()
  const auth = useCmsAuth()
  const { isAuthenticated, user, ai } = auth
  const canRead = useCan('content.read')
  const canUseAgent = useCan('agent.use')
  const canManage = useCan('settings.manage')
  const pluginNav = pluginAdminNav().filter((item) =>
    hasPermission(auth, item.permission ?? 'content.read'),
  )
  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <a
        href="#cms-admin-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        {adminT('shell.skipToContent')}
      </a>
      <div className="mx-auto max-w-5xl px-6 py-8">
        <header className="mb-8 flex flex-wrap items-center gap-4">
          <Link
            to={adminPath('/content')}
            activeOptions={{ exact: true, includeSearch: true }}
            className="text-xl font-bold tracking-tight"
          >
            {name}
            <span className="ml-2 align-middle text-xs font-medium text-neutral-400">
              {adminT('shell.admin')}
            </span>
          </Link>
          {canRead && (
            <nav
              aria-label={adminT('shell.mainNav')}
              className="flex items-center gap-1"
            >
              <NavLink to={adminPath('/content')}>
                {adminT('nav.content')}
              </NavLink>
              {ai?.text && canUseAgent && (
                <NavLink to={adminPath('/agent')}>
                  {adminT('nav.agent')}
                </NavLink>
              )}
              <NavLink to={adminPath('/review')}>
                {adminT('nav.review')}
              </NavLink>
              {pluginNav.map((item) => (
                <NavLink key={item.to} to={adminPath(item.to)}>
                  {item.label}
                </NavLink>
              ))}
              {canManage && (
                <NavLink to={adminPath('/settings')}>
                  {adminT('nav.settings')}
                </NavLink>
              )}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-4">
            <AuthHeaderSlot />
            <Link
              to="/"
              className="text-sm font-medium text-neutral-500 hover:text-neutral-900"
            >
              {adminT('shell.viewSite')}
            </Link>
          </div>
        </header>
        <main id="cms-admin-main" tabIndex={-1} className="outline-none">
          {canRead ? (
            children
          ) : (
            <div className="rounded-xl border border-amber-200 bg-white p-8 text-center shadow-2xs">
              <h1 className="text-lg font-semibold text-neutral-900">
                {adminT('shell.accessRequired')}
              </h1>
              <p className="mx-auto mt-2 max-w-md text-sm text-neutral-600">
                {isAuthenticated
                  ? adminT('shell.signedInNoRole', {
                      name: user?.name ?? 'a customer',
                      role: user?.role ?? 'no role',
                    })
                  : adminT('shell.unauthenticated')}
              </p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <Link
                  to="/"
                  className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
                >
                  {adminT('shell.backToSite')}
                </Link>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
