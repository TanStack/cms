import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

const MODES = [
  { to: '/account', label: 'Account setup' },
  { to: '/product', label: 'Product setup' },
  { to: '/merged', label: 'Merged sections' },
] as const

export function DemoShell({
  children,
  status,
}: {
  children: ReactNode
  status?: string
}) {
  return (
    <div className="shell">
      <div className="atmosphere" aria-hidden="true" />
      <header className="top">
        <div className="brand">
          <span className="mark">TS</span>
          <div>
            <p className="eyebrow">TanStack Onboarding</p>
            <h1>Start dogfood</h1>
          </div>
        </div>
        <p className="lede">
          Account setup and product setup as separate flows — or merged with
          namespaced validation. Optional scripted LLM drive for interests.
        </p>
      </header>

      <nav className="modes" aria-label="Flow mode">
        <Link
          to="/"
          className="mode"
          activeOptions={{ exact: true }}
          activeProps={{ className: 'mode on' }}
        >
          Overview
        </Link>
        {MODES.map((mode) => (
          <Link
            key={mode.to}
            to={mode.to}
            className="mode"
            activeProps={{ className: 'mode on' }}
          >
            {mode.label}
          </Link>
        ))}
      </nav>

      {status ? (
        <p className="status" role="status">
          {status}
        </p>
      ) : null}

      <main className="stage">{children}</main>
    </div>
  )
}
