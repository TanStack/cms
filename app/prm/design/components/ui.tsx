/**
 * Who Does What: shared UI primitives.
 * Tailwind v4 classes against tokens/theme.css. No runtime dependencies.
 * Match the union types below to the CRM schema's enum values if they differ.
 */
import * as React from 'react'

export type Tier = 'tier-1' | 'tier-2' | 'tier-3' | 'unranked'
export type EnrichmentStatus =
  | 'new'
  | 'enriching'
  | 'enriched'
  | 'needs-disambiguation'
  | 'stale'
export type Confidence = 'high' | 'medium' | 'low'
export type InteractionKind =
  | 'met'
  | 'emailed'
  | 'talked'
  | 'panel'
  | 'call'
  | 'intro'

const cx = (...c: Array<string | false | null | undefined>) =>
  c.filter(Boolean).join(' ')

/* ---------- Text ---------- */

export function Eyebrow({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <span
      className={cx(
        'font-mono text-xs font-medium uppercase tracking-[1.5px] text-ink-3',
        className,
      )}
    >
      {children}
    </span>
  )
}

/* ---------- Buttons ---------- */

type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ink'
  | 'outline'
  | 'ghost'
  | 'danger'

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'bg-sea text-white shadow-button hover:-translate-y-px hover:shadow-button-hover active:translate-y-0',
  secondary:
    'bg-cream text-ink shadow-soft hover:-translate-y-px hover:shadow-card active:translate-y-0',
  ink: 'bg-ink text-white hover:-translate-y-px active:translate-y-0',
  outline:
    'border border-field bg-surface text-ink-2 hover:bg-paper hover:border-ink-2',
  ghost: 'text-ink-2 hover:bg-ink/5',
  danger: 'bg-clay-ink text-white hover:-translate-y-px active:translate-y-0',
}

export function Button({
  variant = 'primary',
  size = 'md',
  meta,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: 'sm' | 'md' | 'lg'
  /** Small trailing pill, e.g. a budget: "$1.00 budget" */
  meta?: React.ReactNode
}) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition duration-150 ease-out',
        'disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none',
        size === 'sm' && 'h-10 px-4 text-[13px]',
        size === 'md' && 'h-11 px-[18px] text-sm',
        size === 'lg' && 'h-[52px] px-6 text-base',
        buttonVariants[variant],
        className,
      )}
      {...rest}
    >
      {children}
      {meta ? (
        <span
          className={cx(
            'rounded-full px-2 py-0.5 font-mono text-[11px] font-medium',
            variant === 'primary' || variant === 'ink' || variant === 'danger'
              ? 'bg-white/15'
              : 'text-ink-2',
          )}
        >
          {meta}
        </span>
      ) : null}
    </button>
  )
}

/* ---------- Badges ---------- */

const tierStyles: Record<Tier, { label: string; cls: string }> = {
  'tier-1': { label: 'Tier 1', cls: 'bg-sun text-ink' },
  'tier-2': { label: 'Tier 2', cls: 'bg-sea-tint text-sea' },
  'tier-3': { label: 'Tier 3', cls: 'bg-cream text-ink-2' },
  unranked: {
    label: 'Unranked',
    cls: 'border border-dashed border-field bg-surface text-ink-3',
  },
}

export function TierBadge({ tier }: { tier: Tier }) {
  const t = tierStyles[tier]
  return (
    <span
      className={cx(
        'rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[1px]',
        t.cls,
      )}
    >
      {t.label}
    </span>
  )
}

const statusStyles: Record<
  EnrichmentStatus,
  { label: string; cls: string; dot: string }
> = {
  new: { label: 'New', cls: 'bg-cream text-ink-2', dot: 'bg-ink-3' },
  enriching: {
    label: 'Enriching…',
    cls: 'bg-sea-tint text-sea',
    dot: 'bg-sea-mid motion-safe:animate-pulse',
  },
  enriched: {
    label: 'Enriched',
    cls: 'bg-leaf-tint text-leaf-ink',
    dot: 'bg-leaf',
  },
  'needs-disambiguation': {
    label: 'Needs disambiguation',
    cls: 'bg-clay-tint text-clay-ink',
    dot: 'bg-clay',
  },
  stale: { label: 'Stale', cls: 'bg-sun-tint text-sun-ink', dot: 'bg-sun-dot' },
}

export function StatusBadge({ status }: { status: EnrichmentStatus }) {
  const s = statusStyles[status]
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
        s.cls,
      )}
    >
      <span aria-hidden="true" className={cx('size-1.5 rounded-full', s.dot)} />
      {s.label}
    </span>
  )
}

const confidenceStyles: Record<Confidence, { label: string; cls: string }> = {
  high: { label: 'HIGH', cls: 'bg-leaf-tint text-leaf-ink' },
  medium: { label: 'MEDIUM', cls: 'bg-sun-tint text-sun-ink' },
  low: {
    label: 'LOW / INFERRED',
    cls: 'border border-dashed border-plum bg-surface text-plum-ink',
  },
}

export function ConfidenceBadge({
  confidence,
  suffix,
}: {
  confidence: Confidence
  suffix?: string
}) {
  const c = confidenceStyles[confidence]
  return (
    <span
      className={cx(
        'whitespace-nowrap rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[0.5px]',
        c.cls,
      )}
    >
      {c.label}
      {suffix ? ` ${suffix}` : null}
    </span>
  )
}

/** Interests are always inferred, so the "(inferred)" label is not optional. */
export function InterestChip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-dashed border-plum px-2.5 py-0.5 text-xs text-plum-ink">
      {children} <em className="opacity-85">(inferred)</em>
    </span>
  )
}

export function TagChip({ tag }: { tag: string }) {
  return (
    <span className="rounded-full bg-sand px-2.5 py-1 font-mono text-xs text-ink-2">
      #{tag}
    </span>
  )
}

export function TalkedIndicator({
  count,
  lastDate,
  variant = 'pill',
}: {
  count: number
  lastDate?: string
  /** pill = filled (rows), outlined = hero badge, text = card footer */
  variant?: 'pill' | 'outlined' | 'text'
}) {
  const talked = count > 0
  const label = talked
    ? variant === 'text'
      ? `✓ Talked ${lastDate ?? ''}`.trim()
      : `✓ Talked${count > 1 ? ` ${count}×` : ''}${lastDate ? `, last ${lastDate}` : ''}`
    : variant === 'text'
      ? 'No interaction logged'
      : '○ Not talked yet'

  if (variant === 'text') {
    return (
      <span
        className={cx(
          'text-xs font-medium',
          talked ? 'text-leaf-ink' : 'text-ink-3',
        )}
      >
        {label}
      </span>
    )
  }
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold',
        talked
          ? variant === 'outlined'
            ? 'border border-leaf bg-surface text-leaf-ink'
            : 'bg-leaf-tint text-leaf-ink'
          : 'border border-line-strong bg-surface text-ink-2',
      )}
    >
      {label}
    </span>
  )
}

/* ---------- Callouts & banners ---------- */

export function HookCallout({
  hook,
  size = 'md',
}: {
  hook?: string | null
  size?: 'md' | 'inline'
}) {
  if (size === 'inline') {
    return (
      <div
        className={cx(
          'flex items-baseline gap-2.5 rounded-[10px] px-3.5 py-2.5',
          hook ? 'bg-sun-tint' : 'bg-sand',
        )}
      >
        <span
          className={cx(
            'shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[1.5px]',
            hook ? 'text-sun-ink' : 'text-ink-3',
          )}
        >
          Hook
        </span>
        <span
          className={cx(
            'text-sm font-medium',
            hook ? 'text-ink' : 'text-ink-3',
          )}
        >
          {hook ?? 'No hook yet. Add one from the card.'}
        </span>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-1.5 rounded-card bg-sun-tint px-4 py-3.5">
      <span className="font-mono text-[11px] font-semibold uppercase tracking-[1.5px] text-sun-ink">
        Jack's hook
      </span>
      <p className="m-0 font-display text-[17px] font-semibold leading-[23px] text-ink">
        {hook ?? (
          <span className="font-sans text-sm font-normal text-ink-3">
            No hook yet.
          </span>
        )}
      </p>
    </div>
  )
}

export function AgentBanner({
  tone = 'info',
  title,
  children,
  linkLabel = 'Review →',
  linkHref = '/review',
}: {
  /** info = running/finished, alert = stopped or failed, neutral = AI not configured */
  tone?: 'info' | 'alert' | 'neutral'
  title: React.ReactNode
  children?: React.ReactNode
  linkLabel?: string
  linkHref?: string
}) {
  const tones = {
    info: 'bg-sea-tint text-sea',
    alert: 'bg-clay-tint text-clay-ink',
    neutral: 'bg-sand text-ink-2',
  }
  return (
    <div
      role="status"
      className={cx(
        'flex flex-wrap items-center justify-between gap-3 rounded-card px-4 py-3',
        tones[tone],
      )}
    >
      <div className="flex items-center gap-3">
        {tone === 'info' ? (
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full bg-sea-mid ring-4 ring-sea-mid/25 motion-safe:animate-pulse"
          />
        ) : null}
        <span className="text-sm leading-5">
          <strong className="font-semibold">{title}</strong> {children}
        </span>
      </div>
      <a
        href={linkHref}
        className={cx(
          'inline-flex min-h-11 items-center text-sm font-semibold',
          tone === 'alert' ? 'text-clay-ink' : 'text-sea',
        )}
      >
        {linkLabel}
      </a>
    </div>
  )
}

export function NotInCrmCallout({
  name,
  onSnoop,
  onAddNote,
  noteOpen,
}: {
  name: string
  onSnoop: () => void
  onAddNote: () => void
  noteOpen?: boolean
}) {
  return (
    <div className="flex flex-col gap-3 rounded-card bg-sun-tint p-[18px]">
      <div className="flex flex-col gap-1">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-[1.5px] text-sun-ink">
          Not in CRM ({name})
        </span>
        <p className="m-0 text-base leading-6">
          There is no card for this name, so there is nothing to report. No
          guess was made.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onSnoop}>Snoop the web for this</Button>
        <Button variant="outline" onClick={onAddNote} aria-expanded={noteOpen}>
          Add a note
        </Button>
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  children,
}: {
  title: string
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1 rounded-[10px] border border-dashed border-field p-4">
      <span className="font-display text-base font-bold">{title}</span>
      {children ? (
        <span className="text-[13px] text-ink-2">{children}</span>
      ) : null}
    </div>
  )
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-[10px] border border-clay px-3.5 py-3"
    >
      <span className="text-sm text-clay-ink">
        <strong className="font-semibold">Couldn't load.</strong> {message}
      </span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

export function SkeletonCard() {
  return (
    <div
      aria-hidden="true"
      className="flex gap-2.5 rounded-card border border-line bg-surface p-5"
    >
      <span className="size-14 shrink-0 rounded-card bg-cream motion-safe:animate-pulse" />
      <span className="flex flex-1 flex-col gap-2 pt-1">
        <span className="h-3 w-[90%] rounded-full bg-cream" />
        <span className="h-3 w-[70%] rounded-full bg-cream" />
        <span className="h-2.5 w-[40%] rounded-full bg-sand" />
      </span>
    </div>
  )
}

/* ---------- Avatar ---------- */

const avatarTints = [
  'bg-clay-tint text-clay-ink',
  'bg-sea-tint text-sea',
  'bg-leaf-tint text-leaf-ink',
  'bg-sun-tint text-sun-ink',
  'bg-cream text-ink-2',
]

function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/)
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')
  ).toUpperCase()
}

function hash(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

export function Avatar({
  name,
  photoUrl,
  size = 56,
}: {
  name: string
  photoUrl?: string | null
  size?: 44 | 48 | 52 | 56 | 160
}) {
  const dims: Record<number, string> = {
    44: 'size-11 rounded-[10px] text-base',
    48: 'size-12 rounded-[10px] text-[17px]',
    52: 'size-13 rounded-card text-lg',
    56: 'size-14 rounded-card text-xl',
    160: 'size-40 rounded-card text-[56px] tracking-[-1px]',
  }
  if (photoUrl) {
    return (
      <img
        src={photoUrl}
        alt=""
        className={cx('shrink-0 object-cover', dims[size])}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className={cx(
        'flex shrink-0 items-center justify-center font-display font-bold',
        dims[size],
        avatarTints[hash(name) % avatarTints.length],
      )}
    >
      {initialsOf(name)}
    </span>
  )
}
