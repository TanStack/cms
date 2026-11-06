/**
 * The public chrome — header + footer for the reader-facing routes (home,
 * pages, posts). Driven entirely by the app's `theme`: brand name, tagline,
 * colors, fonts and footer all come from tokens, so a migrated app resembles
 * its source CMS. The three layout families differ mainly in the content area;
 * the docs variant goes full-width (the route supplies its own left sidebar),
 * the others center a column.
 */
import { Link } from '@tanstack/react-router'
import { adminPath, getTheme } from '@tanstack/cms-core'
import { AuthHeaderSlot, useCan } from '../lib/auth'

/** A page to surface in the top nav (published `page` docs). */
export interface NavItem {
  id: string
  label: string
  /** Default `/p/{id}`. */
  href?: string
}

export function SiteShell({
  nav = [],
  children,
}: {
  nav?: Array<NavItem>
  children: React.ReactNode
}) {
  const { name, tagline, variant, footer } = getTheme()
  const canOpenAdmin = useCan('content.read')
  const isDocs = variant === 'docs'

  return (
    <div className="flex min-h-screen flex-col">
      <header
        className="border-b border-[var(--cms-border)] bg-[var(--cms-header-bg)]"
        style={{ fontFamily: 'var(--cms-font-heading)' }}
      >
        <div
          className={`mx-auto flex w-full items-center gap-6 px-6 ${isDocs ? 'py-3' : 'py-4'}`}
          style={{ maxWidth: isDocs ? '100%' : 'var(--cms-page-width)' }}
        >
          <Link to="/" className="flex items-baseline gap-2 whitespace-nowrap">
            <span
              className="text-lg font-bold tracking-tight"
              style={{ color: 'var(--cms-heading)' }}
            >
              {name}
            </span>
            {tagline && !isDocs && (
              <span className="hidden text-sm text-[var(--cms-muted)] sm:inline">
                {tagline}
              </span>
            )}
          </Link>

          {!isDocs && nav.length > 0 && (
            <nav className="hidden items-center gap-4 text-sm sm:flex">
              {nav.map((item) => (
                // Plain anchor: this chrome is shared by apps that may not
                // mount the public routes, where a typed Link would not compile.
                <a
                  key={item.id}
                  href={item.href ?? `/p/${item.id}`}
                  className="font-medium text-[var(--cms-fg)] hover:text-[var(--cms-accent)]"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          )}

          <div className="ml-auto flex items-center gap-4">
            <AuthHeaderSlot />
            {canOpenAdmin && (
              <a
                href={adminPath('/content')}
                className="text-sm font-medium text-[var(--cms-muted)] hover:text-[var(--cms-accent)]"
              >
                Admin
              </a>
            )}
          </div>
        </div>
      </header>

      {isDocs ? (
        <main className="flex-1">{children}</main>
      ) : (
        <main
          className="mx-auto w-full flex-1 px-6 py-10"
          style={{ maxWidth: 'var(--cms-page-width)' }}
        >
          {children}
        </main>
      )}

      <footer className="border-t border-[var(--cms-border)]">
        <div
          className="mx-auto w-full px-6 py-6 text-sm text-[var(--cms-muted)]"
          style={{ maxWidth: isDocs ? '100%' : 'var(--cms-page-width)' }}
        >
          {footer || `© ${name}`}
        </div>
      </footer>
    </div>
  )
}
