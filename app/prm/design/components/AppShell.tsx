/**
 * Who Does What: app shell. Sticky header on desktop, bottom tab bar on phones.
 * Replace <a> with TanStack Router <Link> and drive `active` from useRouterState / useMatchRoute.
 * The event link points at the current event; pass it in rather than hard-coding the slug.
 */
import * as React from 'react'

type NavKey = 'people' | 'event' | 'ask' | 'stale'

export function AppShell({
  active,
  eventHref,
  eventLabel,
  reviewCount,
  userInitial,
  children,
}: {
  active?: NavKey
  eventHref: string
  eventLabel: string // "Summit 2026"
  reviewCount: number
  userInitial: string
  children: React.ReactNode
}) {
  const nav: Array<{
    key: NavKey
    href: string
    label: string
    short: string
  }> = [
    { key: 'people', href: '/people', label: 'People', short: 'People' },
    { key: 'event', href: eventHref, label: eventLabel, short: 'Event' },
    { key: 'ask', href: '/ask', label: 'Ask CRM', short: 'Ask' },
    {
      key: 'stale',
      href: '/stale',
      label: 'Stale & Disambiguate',
      short: 'Cleanup',
    },
  ]

  return (
    <div className="min-h-dvh bg-paper pb-20 text-ink sm:pb-0">
      <header className="sticky top-0 z-10 border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[1150px] flex-wrap items-center gap-x-7 gap-y-2 px-4 py-2.5 sm:px-6">
          <a
            href="/people"
            className="flex min-h-11 items-center gap-2.5 text-ink no-underline"
          >
            <span className="rounded-full bg-sea px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[1.5px] text-white">
              CRM
            </span>
            <span className="font-display text-[21px] font-extrabold tracking-[-0.4px]">
              Who Does What
            </span>
          </a>

          <nav
            aria-label="Main"
            className="hidden flex-1 flex-wrap gap-0.5 sm:flex"
          >
            {nav.map((n) => (
              <a
                key={n.key}
                href={n.href}
                aria-current={active === n.key ? 'page' : undefined}
                className={
                  active === n.key
                    ? 'inline-flex min-h-10 items-center rounded-full bg-ink px-3.5 text-sm font-semibold text-white no-underline'
                    : 'inline-flex min-h-10 items-center rounded-full px-3.5 text-sm font-medium text-ink-2 no-underline hover:bg-ink/5'
                }
              >
                {n.label}
              </a>
            ))}
          </nav>

          <div className="ml-auto flex flex-wrap items-center gap-1.5 sm:ml-0">
            <a
              href="/review"
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-sea py-0 pl-4 pr-2 text-sm font-semibold text-white no-underline shadow-button"
            >
              <span className="hidden sm:inline">Review Queue</span>
              <span className="sm:hidden">Review</span>
              <span
                aria-label={`${reviewCount} ${reviewCount === 1 ? 'change' : 'changes'} waiting`}
                className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-sun px-1.5 font-mono text-xs font-semibold text-ink"
              >
                {reviewCount}
              </span>
            </a>
            <a
              href="/agent"
              className="hidden min-h-10 items-center rounded-full px-3 text-[13px] font-medium text-ink-2 no-underline hover:bg-ink/5 sm:inline-flex"
            >
              Agent
            </a>
            <a
              href="/content"
              className="hidden min-h-10 items-center rounded-full px-3 text-[13px] font-medium text-ink-2 no-underline hover:bg-ink/5 sm:inline-flex"
            >
              Content
            </a>
            <span
              role="img"
              aria-label="Signed in"
              className="hidden size-9 items-center justify-center rounded-full bg-cream font-display text-[15px] font-bold text-ink-2 sm:inline-flex"
            >
              {userInitial}
            </span>
          </div>
        </div>
      </header>

      {children}

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 grid grid-cols-4 border-t border-line bg-surface px-2 pb-[max(18px,env(safe-area-inset-bottom))] pt-1.5 sm:hidden"
      >
        {nav.map((n) => (
          <a
            key={n.key}
            href={n.href}
            aria-current={active === n.key ? 'page' : undefined}
            className={
              active === n.key
                ? 'flex min-h-12 items-center justify-center rounded-full bg-cream text-xs font-bold text-ink no-underline'
                : 'flex min-h-12 items-center justify-center text-xs font-medium text-ink-2 no-underline'
            }
          >
            {n.short}
          </a>
        ))}
      </nav>
    </div>
  )
}

/** Page header used by every screen: eyebrow, H1 (ends with a period), optional lede and right slot. */
export function PageHeader({
  eyebrow,
  title,
  lede,
  aside,
}: {
  eyebrow: React.ReactNode
  title: string
  lede?: React.ReactNode
  aside?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6">
      <div className="flex max-w-[760px] flex-col gap-2.5">
        <span className="font-mono text-xs font-medium uppercase tracking-[1.5px] text-ink-3">
          {eyebrow}
        </span>
        <h1 className="m-0 font-display text-[40px] font-bold leading-[44px] tracking-[-0.6px] sm:text-[52px] sm:leading-[56px] sm:tracking-[-0.8px]">
          {title}
        </h1>
        {lede ? (
          <p className="m-0 text-[17px] leading-[26px] text-ink-2">{lede}</p>
        ) : null}
      </div>
      {aside}
    </div>
  )
}

/** Main content column. Ask uses `narrow`. */
export function PageMain({
  narrow,
  children,
}: {
  narrow?: boolean
  children: React.ReactNode
}) {
  return (
    <main
      className={
        (narrow ? 'max-w-[860px] ' : 'max-w-[1150px] ') +
        'mx-auto flex w-full flex-col gap-7 px-4 pb-16 pt-8 sm:px-6 sm:pt-10'
      }
    >
      {children}
    </main>
  )
}
