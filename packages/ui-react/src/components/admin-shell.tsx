/**
 * The admin chrome — the editor, content agent, and review queue. This is the
 * CMS itself, so it keeps the neutral TanStack look across every app (only the
 * brand name follows the app's theme). The public-facing routes use SiteShell.
 *
 * The chrome styles itself from the `--cms-admin-*` tokens (see styles.css),
 * which swap for a dark palette when `data-cms-theme="dark"` is set. The header
 * carries a light/dark/system toggle and opens the ⌘K command palette.
 */
import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  adminBasePath,
  adminPath,
  getTheme,
  hasPermission,
  pluginAdminNav,
} from '@tanstack/cms-core'
import { AuthHeaderSlot, useCan, useCmsAuth } from '../lib/auth'
import { adminT } from '../lib/i18n'
import { useAdminTheme } from '../lib/admin-theme'
import { CommandPalette } from './command-palette'
import type { PaletteDocSearch } from './command-palette'
import type { AdminMessageId } from '../lib/i18n'
import type { AdminThemePreference } from '../lib/admin-theme'

function NavLink({
  to,
  children,
  exact,
}: {
  to: string
  children: React.ReactNode
  /** Match only this exact path (the dashboard at the admin base, a prefix of
   * every admin route, needs this so it is not active everywhere). */
  exact?: boolean
}) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: exact ?? to === adminPath('/content') }}
      className="rounded-md px-3 py-1.5 text-sm font-medium text-[var(--cms-admin-muted)] hover:bg-[var(--cms-admin-hover)] focus-visible:outline-2 focus-visible:outline-[var(--cms-admin-ring)] data-[status=active]:bg-[var(--cms-admin-active-bg)] data-[status=active]:text-[var(--cms-admin-active-fg)]"
    >
      {children}
    </Link>
  )
}

const THEME_ICON: Record<AdminThemePreference, string> = {
  light: '☀',
  dark: '☾',
  system: '◐',
}
const THEME_LABEL: Record<AdminThemePreference, AdminMessageId> = {
  light: 'theme.light',
  dark: 'theme.dark',
  system: 'theme.system',
}

function ThemeToggle() {
  const { preference, cycle } = useAdminTheme()
  return (
    <button
      type="button"
      onClick={cycle}
      aria-label={adminT('theme.switchTo', {
        mode: adminT(THEME_LABEL[preference]),
      })}
      title={adminT('theme.toggle')}
      className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--cms-admin-muted)] ring-1 ring-[var(--cms-admin-border-strong)] hover:bg-[var(--cms-admin-hover)] hover:text-[var(--cms-admin-fg)] focus-visible:outline-2 focus-visible:outline-[var(--cms-admin-ring)]"
    >
      <span aria-hidden="true">{THEME_ICON[preference]}</span>
    </button>
  )
}

function PaletteButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-keyshortcuts="Control+K Meta+K"
      title={adminT('palette.openShortcut')}
      className="hidden items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--cms-admin-muted)] ring-1 ring-[var(--cms-admin-border-strong)] hover:bg-[var(--cms-admin-hover)] hover:text-[var(--cms-admin-fg)] focus-visible:outline-2 focus-visible:outline-[var(--cms-admin-ring)] sm:flex"
    >
      <span>{adminT('palette.open')}</span>
      <kbd
        aria-hidden="true"
        className="rounded bg-[var(--cms-admin-surface-2)] px-1.5 py-0.5 font-sans text-[10px]"
      >
        ⌘K
      </kbd>
    </button>
  )
}

export function AdminShell({
  children,
  paletteSearch,
}: {
  children: React.ReactNode
  /** Document search for the ⌘K palette (see `CommandPalette`'s `search`). */
  paletteSearch?: PaletteDocSearch
}) {
  const { name } = getTheme()
  const auth = useCmsAuth()
  const { isAuthenticated, user, ai } = auth
  const canRead = useCan('content.read')
  const canUseAgent = useCan('agent.use')
  const canManage = useCan('settings.manage')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const pluginNav = pluginAdminNav().filter((item) =>
    hasPermission(auth, item.permission ?? 'content.read'),
  )
  // The dashboard is the admin index; it only exists when the admin mounts
  // under a base path (bare `/cms`), not when it shares the site root.
  const hasAdminBase = adminBasePath() !== ''

  // Global ⌘K / Ctrl+K shortcut to open the palette (ignored while typing in a
  // field, so editor shortcuts keep working). Only when the session can read.
  useEffect(() => {
    if (!canRead) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        const el = e.target as HTMLElement | null
        const typing =
          el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.isContentEditable)
        if (typing) return
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canRead])

  return (
    <div className="min-h-screen bg-[var(--cms-admin-bg)] text-[var(--cms-admin-fg)]">
      <a
        href="#cms-admin-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-[var(--cms-admin-surface)] focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        {adminT('shell.skipToContent')}
      </a>
      <div className="mx-auto max-w-5xl px-6 py-8">
        <header className="mb-8 flex flex-wrap items-center gap-4">
          <Link
            to={adminPath('/content')}
            activeOptions={{ exact: true, includeSearch: true }}
            className="text-xl font-bold tracking-tight text-[var(--cms-admin-fg-strong)]"
          >
            {name}
            <span className="ml-2 align-middle text-xs font-medium text-[var(--cms-admin-faint)]">
              {adminT('shell.admin')}
            </span>
          </Link>
          {canRead && (
            <nav
              aria-label={adminT('shell.mainNav')}
              className="flex items-center gap-1"
            >
              {hasAdminBase && (
                <NavLink to={adminPath('')} exact>
                  {adminT('nav.dashboard')}
                </NavLink>
              )}
              <NavLink to={adminPath('/content')}>
                {adminT('nav.content')}
              </NavLink>
              <NavLink to={adminPath('/media')}>{adminT('nav.media')}</NavLink>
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
              <NavLink to={adminPath('/profile')}>
                {adminT('nav.profile')}
              </NavLink>
            </nav>
          )}
          <div className="ml-auto flex items-center gap-3">
            {canRead && <PaletteButton onOpen={() => setPaletteOpen(true)} />}
            <ThemeToggle />
            <AuthHeaderSlot />
            <Link
              to="/"
              className="text-sm font-medium text-[var(--cms-admin-faint)] hover:text-[var(--cms-admin-fg)]"
            >
              {adminT('shell.viewSite')}
            </Link>
          </div>
        </header>
        <main id="cms-admin-main" tabIndex={-1} className="outline-none">
          {canRead ? (
            children
          ) : (
            <div className="rounded-xl border border-amber-200 bg-[var(--cms-admin-surface)] p-8 text-center shadow-2xs">
              <h1 className="text-lg font-semibold text-[var(--cms-admin-fg-strong)]">
                {adminT('shell.accessRequired')}
              </h1>
              <p className="mx-auto mt-2 max-w-md text-sm text-[var(--cms-admin-muted)]">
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
                  className="rounded-md bg-[var(--cms-admin-active-bg)] px-4 py-2 text-sm font-medium text-[var(--cms-admin-active-fg)] hover:opacity-90"
                >
                  {adminT('shell.backToSite')}
                </Link>
              </div>
            </div>
          )}
        </main>
      </div>
      {canRead && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          search={paletteSearch}
        />
      )}
    </div>
  )
}
