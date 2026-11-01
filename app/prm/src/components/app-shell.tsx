/**
 * PRM app shell:
 * - Sticky header on desktop with instance name, main nav, quick "+ Capture"
 *   button, optional Review Queue pill (shown when `approvalRequired` is true
 *   or pending items exist), theme toggle, and user menu.
 * - Mobile-first bottom tab bar (`Home`, `People`, center `+` capture button,
 *   `Groups`, `Ask`) on phones.
 */
import { Link, linkOptions } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { reviewSnapshot } from '@tanstack/cms-api/start'
import { useAdminTheme, useCmsAuth } from '@tanstack/cms-ui-react'
import type * as React from 'react'
import { usePrmInstance } from '../instance-context'
import { CaptureSheet } from './capture-sheet'
import { QueueCount, cx } from './ui'
import '../styles.css'

export type NavKey =
  | 'home'
  | 'people'
  | 'groups'
  | 'summit'
  | 'ask'
  | 'stale'
  | 'settings'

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

const desktopNav = linkOptions([
  { to: '/people' },
  { to: '/groups' },
  { to: '/ask' },
  { to: '/stale' },
])

const desktopNavLabels: Array<{
  key: NavKey
  label: string
}> = [
  { key: 'people', label: 'People' },
  { key: 'groups', label: 'Groups & Events' },
  { key: 'ask', label: 'Ask PRM' },
  { key: 'stale', label: 'Stale & Disambiguate' },
]

export function AppShell({
  active,
  children,
}: {
  active?: NavKey
  children: React.ReactNode
}) {
  const reviewCount = useReviewCount()
  const instance = usePrmInstance()
  const { user } = useCmsAuth()
  const { resolved, setPreference } = useAdminTheme()
  const [captureOpen, setCaptureOpen] = useState(false)

  const userName = user?.name ?? user?.email ?? 'User'
  const normalizedActive: NavKey | undefined =
    active === 'summit' ? 'groups' : active

  const showReviewPill =
    instance.approvalRequired || (reviewCount !== null && reviewCount > 0)

  function toggleTheme() {
    setPreference(resolved === 'dark' ? 'light' : 'dark')
  }

  return (
    <div className="flex min-h-dvh flex-col bg-paper pb-[82px] text-ink sm:pb-0">
      <header className="sticky top-0 z-20 border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[1150px] flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-2.5 sm:px-6">
          <Link
            to="/"
            className="flex min-h-11 items-center gap-2.5 text-ink no-underline hover:text-ink"
          >
            <span className="rounded-full bg-sea px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[1.5px] text-white">
              PRM
            </span>
            <span className="font-display text-lg font-extrabold tracking-[-0.4px] sm:text-[21px]">
              {instance.name || 'Who Does What'}
            </span>
          </Link>

          <nav
            aria-label="Main"
            className="hidden flex-1 flex-wrap gap-0.5 sm:flex"
          >
            {desktopNav.map((link, i) => {
              const item = desktopNavLabels[i]!
              const isActive = normalizedActive === item.key
              return (
                <Link
                  key={item.key}
                  {...link}
                  aria-current={isActive ? 'page' : undefined}
                  className={cx(
                    'inline-flex min-h-10 items-center rounded-full px-3.5 text-sm no-underline',
                    isActive
                      ? 'bg-ink font-semibold text-paper hover:text-paper'
                      : 'font-medium text-ink-2 hover:bg-ink/5 hover:text-ink',
                  )}
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCaptureOpen(true)}
              className="hidden min-h-10 cursor-pointer items-center gap-1.5 rounded-full bg-ink px-3.5 text-xs font-semibold text-paper shadow-button hover:opacity-90 sm:inline-flex"
            >
              + Capture
            </button>

            {showReviewPill && (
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
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                resolved === 'dark'
                  ? 'Switch to light theme'
                  : 'Switch to dark theme'
              }
              title={
                resolved === 'dark'
                  ? 'Switch to light theme'
                  : 'Switch to dark theme'
              }
              className="inline-flex size-10 cursor-pointer items-center justify-center rounded-full border border-line bg-paper text-sm text-ink-2 hover:text-ink"
            >
              {resolved === 'dark' ? '☀' : '☾'}
            </button>

            <Link
              to="/agent"
              className="hidden min-h-10 items-center rounded-full px-3 text-[13px] font-medium text-ink-2 no-underline hover:bg-ink/5 hover:text-ink md:inline-flex"
            >
              Agent
            </Link>
            <Link
              to="/content"
              className="hidden min-h-10 items-center rounded-full px-3 text-[13px] font-medium text-ink-2 no-underline hover:bg-ink/5 hover:text-ink md:inline-flex"
            >
              Content
            </Link>
            <Link
              to="/prm-settings"
              aria-label={`Settings (signed in as ${userName})`}
              title={`Settings — signed in as ${userName}`}
              className={cx(
                'inline-flex size-9 items-center justify-center rounded-full font-display text-[15px] font-bold no-underline',
                normalizedActive === 'settings'
                  ? 'bg-ink text-paper'
                  : 'bg-cream text-ink-2 hover:text-ink',
              )}
            >
              {userName.slice(0, 1).toUpperCase()}
            </Link>
          </div>
        </div>
      </header>

      {children}

      <CaptureSheet
        open={captureOpen}
        onClose={() => setCaptureOpen(false)}
      />

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 items-center border-t border-line bg-surface px-2 pt-1.5 pb-[max(14px,env(safe-area-inset-bottom))] sm:hidden"
      >
        <Link
          to="/"
          aria-current={normalizedActive === 'home' ? 'page' : undefined}
          className={cx(
            'flex min-h-11 items-center justify-center rounded-full text-xs text-ink no-underline hover:text-ink',
            normalizedActive === 'home'
              ? 'bg-cream font-bold'
              : 'font-medium text-ink-2',
          )}
        >
          Home
        </Link>
        <Link
          to="/people"
          aria-current={normalizedActive === 'people' ? 'page' : undefined}
          className={cx(
            'flex min-h-11 items-center justify-center rounded-full text-xs text-ink no-underline hover:text-ink',
            normalizedActive === 'people'
              ? 'bg-cream font-bold'
              : 'font-medium text-ink-2',
          )}
        >
          People
        </Link>
        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={() => setCaptureOpen(true)}
            aria-label="Quick capture"
            className="inline-flex size-12 cursor-pointer items-center justify-center rounded-full bg-sea font-display text-2xl font-bold text-white shadow-button"
          >
            +
          </button>
        </div>
        <Link
          to="/groups"
          aria-current={normalizedActive === 'groups' ? 'page' : undefined}
          className={cx(
            'flex min-h-11 items-center justify-center rounded-full text-xs text-ink no-underline hover:text-ink',
            normalizedActive === 'groups'
              ? 'bg-cream font-bold'
              : 'font-medium text-ink-2',
          )}
        >
          Groups
        </Link>
        <Link
          to="/ask"
          aria-current={normalizedActive === 'ask' ? 'page' : undefined}
          className={cx(
            'flex min-h-11 items-center justify-center rounded-full text-xs text-ink no-underline hover:text-ink',
            normalizedActive === 'ask'
              ? 'bg-cream font-bold'
              : 'font-medium text-ink-2',
          )}
        >
          Ask
        </Link>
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
        <h1 className="m-0 font-display text-[36px] leading-[40px] font-bold tracking-[-0.6px] break-words sm:text-[52px] sm:leading-[56px] sm:tracking-[-0.8px]">
          {title}
        </h1>
        {lede ? (
          <p className="m-0 text-base leading-[25px] text-ink-2 sm:text-[17px] sm:leading-[26px]">
            {lede}
          </p>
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
        'mx-auto flex w-full min-w-0 flex-col gap-6 px-4 pt-6 pb-16 sm:gap-7 sm:px-6 sm:pt-10',
        className,
      )}
    >
      {children}
    </main>
  )
}
