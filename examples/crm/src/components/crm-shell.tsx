import { Link } from '@tanstack/react-router'
import { AuthHeaderSlot } from '@tanstack/cms-ui-react'
import type { ReactNode } from 'react'

export function CrmShell({
  active,
  children,
}: {
  active?: 'people' | 'summit' | 'ask' | 'stale'
  children: ReactNode
}) {
  const navLinkClass = (isActive: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      isActive
        ? 'bg-slate-900 text-white'
        : 'text-slate-700 hover:bg-slate-200/70'
    }`

  return (
    <div className="min-h-screen bg-stone-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-6">
            <Link to="/people" className="group flex items-baseline gap-2">
              <span className="rounded bg-amber-600 px-2 py-0.5 text-xs font-bold tracking-wider text-white uppercase">
                CRM
              </span>
              <span className="text-lg font-bold tracking-tight text-slate-900">
                Who Does What
              </span>
            </Link>
            <nav
              aria-label="CRM navigation"
              className="flex flex-wrap items-center gap-1"
            >
              <Link to="/people" className={navLinkClass(active === 'people')}>
                People
              </Link>
              <Link
                to="/events/$id"
                params={{ id: 'ai-coding-summit-2026' }}
                className={navLinkClass(active === 'summit')}
              >
                Summit 2026
              </Link>
              <Link to="/ask" className={navLinkClass(active === 'ask')}>
                Ask CRM
              </Link>
              <Link to="/stale" className={navLinkClass(active === 'stale')}>
                Stale & Disambiguate
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-3 text-xs font-medium text-slate-600">
            <Link
              to="/review"
              className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-900 hover:bg-amber-100"
            >
              Review Queue
            </Link>
            <Link
              to="/agent"
              className="rounded-md border border-stone-200 px-2.5 py-1 hover:bg-stone-100"
            >
              /agent
            </Link>
            <Link
              to="/content"
              className="rounded-md border border-stone-200 px-2.5 py-1 hover:bg-stone-100"
            >
              /content
            </Link>
            <AuthHeaderSlot />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  )
}

export function TierBadge({ tier }: { tier?: string }) {
  const styles: Record<string, string> = {
    'tier-1': 'bg-amber-100 text-amber-900 border-amber-300',
    'tier-2': 'bg-sky-100 text-sky-900 border-sky-300',
    'tier-3': 'bg-stone-100 text-stone-700 border-stone-300',
    unranked: 'bg-stone-100 text-stone-500 border-stone-200',
  }
  const label = tier ?? 'unranked'
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${
        styles[label] ?? styles.unranked
      }`}
    >
      {label}
    </span>
  )
}

export function StatusBadge({ status }: { status?: string }) {
  const styles: Record<string, string> = {
    enriched: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    enriching: 'bg-blue-50 text-blue-800 border-blue-200',
    'needs-disambiguation': 'bg-rose-50 text-rose-800 border-rose-300',
    stale: 'bg-orange-50 text-orange-800 border-orange-300',
    new: 'bg-stone-100 text-stone-700 border-stone-300',
  }
  const s = status ?? 'new'
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
        styles[s] ?? styles.new
      }`}
    >
      {s}
    </span>
  )
}

export function ConfidenceBadge({ confidence }: { confidence?: string }) {
  const styles: Record<string, string> = {
    high: 'bg-emerald-100 text-emerald-900',
    medium: 'bg-amber-100 text-amber-900',
    low: 'bg-purple-100 text-purple-900',
  }
  const c = confidence ?? 'low'
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${
        styles[c] ?? styles.low
      }`}
    >
      {c === 'low' ? 'low / inferred' : c}
    </span>
  )
}
