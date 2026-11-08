/**
 * The previewer's top chrome: a thin nav bar linking the four surfaces
 * (Docs / Search / Ask / Report) plus AI settings, wrapped around a centered
 * content column. Deliberately small — the docs themselves are the product.
 */
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
// Every previewer route imports from this module, so this side-effect import is
// the single place the tanstack.com skin (fonts, prose, code) is pulled in.
import '../app.css'

const NAV: Array<{ to: string; label: string }> = [
  { to: '/', label: 'Home' },
  { to: '/docs', label: 'Docs' },
  { to: '/search', label: 'Search' },
  { to: '/ask', label: 'Ask' },
  { to: '/report', label: 'Report' },
]

export function DevNav() {
  return (
    <header className="border-b border-[var(--cms-border,#e6e8eb)]">
      <nav className="mx-auto flex max-w-[82rem] items-center gap-4 px-6 py-3 text-sm">
        <span className="font-semibold text-[var(--cms-heading,#1c2024)]">
          Docs Preview
        </span>
        <div className="flex items-center gap-3">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="text-[var(--cms-muted,#6b7280)] hover:text-[var(--cms-accent,#3b5bff)]"
              activeProps={{
                className: 'text-[var(--cms-accent,#3b5bff)] font-medium',
              }}
              activeOptions={{ exact: item.to === '/' }}
            >
              {item.label}
            </Link>
          ))}
        </div>
        <div className="ml-auto">
          <Link
            to="/ai-settings"
            className="text-[var(--cms-muted,#6b7280)] hover:text-[var(--cms-accent,#3b5bff)]"
          >
            AI settings
          </Link>
        </div>
      </nav>
    </header>
  )
}

export function Page({
  title,
  intro,
  children,
}: {
  title?: string
  intro?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="min-h-screen bg-white text-[var(--cms-fg,#353841)]">
      <DevNav />
      <main className="mx-auto max-w-[82rem] px-6 py-10">
        {title ? (
          <h1 className="text-2xl font-semibold text-[var(--cms-heading,#1c2024)]">
            {title}
          </h1>
        ) : null}
        {intro ? (
          <p className="mt-2 max-w-[46rem] text-[var(--cms-muted,#6b7280)]">
            {intro}
          </p>
        ) : null}
        <div className="mt-6">{children}</div>
      </main>
    </div>
  )
}
