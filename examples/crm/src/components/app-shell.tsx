/**
 * Who Does What: app shell (from `design/components/AppShell.tsx`).
 * Sticky header on desktop, bottom tab bar on phones.
 */
import { Link, linkOptions } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { reviewSnapshot } from '@tanstack/cms-api/start'
import { useCmsAuth } from '@tanstack/cms-ui-react'
import type * as React from 'react'
import { QueueCount, cx } from './ui'
import '../styles.css'

export const CURRENT_EVENT = {
  id: 'ai-coding-summit-2026',
  label: 'Summit 2026',
} as const

type NavKey = 'people' | 'summit' | 'ask' | 'stale'

const REVIEW_CHANGED = 'crm:review-changed'

/** Ask the header to re-read the Review Queue count right away. */
export function notifyReviewChanged() {
  window.dispatchEvent(new Event(REVIEW_CHANGED))
}

function useReviewCount() {
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => {
      reviewSnapshot()
        .then((snap) => {
          if (alive) setCount(snap.pending.length)
        })
        .catch(() => {
          if (alive) setCount(null)
        })
    }
    load()
    const timer = window.setInterval(load, 10_000)
    window.addEventListener('focus', load)
    window.addEventListener(REVIEW_CHANGED, load)
    return () => {
      alive = false
      window.clearInterval(timer)
      window.removeEventListener('focus', load)
      window.removeEventListener(REVIEW_CHANGED, load)
    }
  }, [])
  return count
}

const nav = linkOptions([
  { to: '/people' },
  { to: '/events/$id', params: { id: CURRENT_EVENT.id } },
  { to: '/ask' },
  { to: '/stale' },
])

const navLabels: Array<{ key: NavKey; label: string; short: string }> = [
  { key: 'people', label: 'People', short: 'People' },
  { key: 'summit', label: CURRENT_EVENT.label, short: 'Summit' },
  { key: 'ask', label: 'Ask CRM', short: 'Ask' },
  { key: 'stale', label: 'Stale & Disambiguate', short: 'Cleanup' },
]

export function AppShell({
  active,
  children,
}: {
  active?: NavKey
  children: React.ReactNode
}) {
  const reviewCount = useReviewCount()
  const { user } = useCmsAuth()
  const userName = user?.name ?? 'Jack'

  return (
    <div className="flex min-h-dvh flex-col bg-paper pb-[74px] text-ink [color-scheme:light] sm:pb-0">
      <header className="sticky top-0 z-20 border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[1150px] flex-wrap items-center justify-between gap-x-7 gap-y-2 px-4 py-2.5 sm:px-6">
          <Link
            to="/people"
            className="flex min-h-11 items-center gap-2.5 text-ink no-underline hover:text-ink"
          >
            <span className="rounded-full bg-sea px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[1.5px] text-white">
              CRM
            </span>
            <span className="font-display text-lg font-extrabold tracking-[-0.4px] sm:text-[21px]">
              Who Does What
            </span>
          </Link>

          <nav
            aria-label="Main"
            className="hidden flex-1 flex-wrap gap-0.5 sm:flex"
          >
            {nav.map((link, i) => {
              const item = navLabels[i]!
              const isActive = active === item.key
              return (
                <Link
                  key={item.key}
                  {...link}
                  aria-current={isActive ? 'page' : undefined}
                  className={cx(
                    'inline-flex min-h-10 items-center rounded-full px-3.5 text-sm no-underline',
                    isActive
                      ? 'bg-ink font-semibold text-white hover:text-white'
                      : 'font-medium text-ink-2 hover:bg-ink/5 hover:text-ink',
                  )}
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              to="/review"
              aria-label={
                reviewCount === null
                  ? 'Review Queue'
                  : `Review Queue, ${reviewCount} ${reviewCount === 1 ? 'change' : 'changes'} waiting`
              }
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-sea py-0 pr-2 pl-4 text-sm font-semibold text-white no-underline shadow-button hover:text-white sm:min-h-10"
            >
              <span className="hidden sm:inline">Review Queue</span>
              <span className="sm:hidden">Review</span>
              <QueueCount count={reviewCount} />
            </Link>
            <Link
              to="/agent"
              className="hidden min-h-10 items-center rounded-full px-3 text-[13px] font-medium text-ink-2 no-underline hover:bg-ink/5 hover:text-ink sm:inline-flex"
            >
              Agent
            </Link>
            <Link
              to="/content"
              className="hidden min-h-10 items-center rounded-full px-3 text-[13px] font-medium text-ink-2 no-underline hover:bg-ink/5 hover:text-ink sm:inline-flex"
            >
              Content
            </Link>
            <span
              role="img"
              aria-label={`Signed in as ${userName}`}
              title={`Signed in as ${userName}`}
              className="hidden size-9 items-center justify-center rounded-full bg-cream font-display text-[15px] font-bold text-ink-2 sm:inline-flex"
            >
              {userName.slice(0, 1).toUpperCase()}
            </span>
          </div>
        </div>
      </header>

      {children}

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-line bg-surface px-2 pt-1.5 pb-[max(18px,env(safe-area-inset-bottom))] sm:hidden"
      >
        {nav.map((link, i) => {
          const item = navLabels[i]!
          const isActive = active === item.key
          return (
            <Link
              key={item.key}
              {...link}
              aria-current={isActive ? 'page' : undefined}
              className={cx(
                'flex min-h-12 items-center justify-center rounded-full text-xs text-ink no-underline hover:text-ink',
                isActive ? 'bg-cream font-bold' : 'font-medium text-ink-2',
              )}
            >
              {item.short}
            </Link>
          )
        })}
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
      <div className="flex max-w-[760px] min-w-0 flex-col gap-2.5">
        {typeof eyebrow === 'string' ? (
          <span className="font-mono text-xs font-medium tracking-[1.5px] text-ink-3 uppercase">
            {eyebrow}
          </span>
        ) : (
          eyebrow
        )}
        <h1 className="m-0 font-display text-[40px] leading-[44px] font-bold tracking-[-0.6px] break-words sm:text-[52px] sm:leading-[56px] sm:tracking-[-0.8px]">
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
  className,
  children,
}: {
  narrow?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <main
      className={cx(
        narrow ? 'max-w-[860px]' : 'max-w-[1150px]',
        'mx-auto flex w-full min-w-0 flex-col gap-7 px-4 pt-8 pb-16 sm:px-6 sm:pt-10',
        className,
      )}
    >
      {children}
    </main>
  )
}
