import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

const MODES = [
  { to: '/account', label: 'Account setup' },
  { to: '/product', label: 'Product setup' },
  { to: '/merged', label: 'Merged sections' },
  { to: '/entertainment', label: 'Entertainment' },
] as const

function ModeNav() {
  return (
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
  )
}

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
          namespaced validation. Live or scripted LLM drive for interests.
        </p>
      </header>

      <ModeNav />

      {status ? (
        <p className="status" role="status">
          {status}
        </p>
      ) : null}

      <main className="stage">{children}</main>
    </div>
  )
}

/** Full-width variant layout: the source that defines the panel on the left, the live panel on the right. */
export function SplitShell({
  children,
  docsHtml,
  status,
}: {
  children: ReactNode
  docsHtml: string
  status?: string
}) {
  return (
    <div className="split-shell">
      <header className="split-top">
        <Link to="/" className="brand compact">
          <span className="mark">TS</span>
          <span>
            <span className="eyebrow">TanStack Onboarding</span>
            <span className="brand-title">Start dogfood</span>
          </span>
        </Link>
        <ModeNav />
      </header>

      <main className="split">
        <article
          className="pane pane-docs"
          aria-label="How this panel is built"
        >
          <p className="pane-label">Source</p>
          <div
            className="prose"
            dangerouslySetInnerHTML={{ __html: docsHtml }}
          />
        </article>
        <section className="pane pane-live" aria-label="Live panel">
          <p className="pane-label">Live panel</p>
          {status ? (
            <p className="status" role="status">
              {status}
            </p>
          ) : null}
          <div className="stage">{children}</div>
        </section>
      </main>
    </div>
  )
}
