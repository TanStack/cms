/**
 * Who Does What: shared UI primitives (from `design/components/ui.tsx`).
 * Tier, status, confidence, inferred, talked, hook, banner and avatar render
 * only through this file.
 */
import { Link } from '@tanstack/react-router'
import type * as React from 'react'
import type {
  CONFIDENCE_OPTIONS,
  ENRICHMENT_STATUS_OPTIONS,
  TIER_OPTIONS,
} from '../collections'

export type Tier = (typeof TIER_OPTIONS)[number]
export type EnrichmentStatus = (typeof ENRICHMENT_STATUS_OPTIONS)[number]
export type Confidence = (typeof CONFIDENCE_OPTIONS)[number]

export const cx = (...c: Array<string | false | null | undefined>) =>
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
        'font-mono text-xs font-medium tracking-[1.5px] text-ink-3 uppercase',
        className,
      )}
    >
      {children}
    </span>
  )
}

/* ---------- Surfaces & fields ---------- */

export function Card({
  as: Tag = 'section',
  className,
  children,
  ...rest
}: {
  as?: 'section' | 'article' | 'div'
  className?: string
  children: React.ReactNode
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <Tag
      className={cx(
        'rounded-card border border-line bg-surface shadow-card',
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  )
}

export const fieldClass =
  'h-11 rounded-field border border-field bg-surface px-3 text-sm text-ink placeholder:text-ink-3/80'

export const fieldLabelClass =
  'flex flex-col gap-1 text-xs font-semibold text-ink-2'

/* ---------- Buttons ---------- */

type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ink'
  | 'outline'
  | 'ghost'
  | 'danger'
type ButtonSize = 'sm' | 'md' | 'lg'

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'bg-sea text-white shadow-button hover:-translate-y-px hover:text-white hover:shadow-button-hover active:translate-y-0',
  secondary:
    'bg-cream text-ink shadow-soft hover:-translate-y-px hover:shadow-card active:translate-y-0',
  ink: 'bg-ink text-paper hover:-translate-y-px hover:text-paper active:translate-y-0',
  outline:
    'border border-field bg-surface text-ink-2 hover:border-ink-2 hover:bg-paper hover:text-ink-2',
  ghost: 'text-ink-2 hover:bg-ink/5',
  danger:
    'bg-clay text-white hover:-translate-y-px hover:text-white active:translate-y-0',
}

/** Class list for a button, also used to style router `<Link>`s as buttons. */
export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  className?: string,
) {
  return cx(
    'inline-flex items-center justify-center gap-2 rounded-full font-semibold no-underline transition duration-150 ease-out',
    'disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none',
    size === 'sm' && 'h-10 px-4 text-[13px]',
    size === 'md' && 'h-11 px-[18px] text-sm',
    size === 'lg' && 'h-[52px] px-6 text-base',
    buttonVariants[variant],
    className,
  )
}

export function Button({
  variant = 'primary',
  size = 'md',
  meta,
  disabledReason,
  className,
  children,
  type = 'button',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Small trailing pill, e.g. a budget: "$1.00 budget" */
  meta?: React.ReactNode
  /** Shown as a tooltip when the button is disabled, e.g. "AI isn't configured". */
  disabledReason?: string
}) {
  const button = (
    <button
      type={type}
      className={buttonClass(variant, size, className)}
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
  // Disabled buttons swallow pointer events, so the tooltip lives on a wrapper.
  if (rest.disabled && disabledReason) {
    return (
      <span title={disabledReason} className="inline-flex cursor-not-allowed">
        {button}
      </span>
    )
  }
  return button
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

export function tierLabel(tier?: string) {
  return tierStyles[(tier as Tier) ?? 'unranked']?.label ?? 'Unranked'
}

export function TierBadge({
  tier,
  size = 'md',
}: {
  tier?: string
  size?: 'sm' | 'md'
}) {
  const t = tierStyles[(tier as Tier) ?? 'unranked'] ?? tierStyles.unranked
  return (
    <span
      className={cx(
        'shrink-0 rounded-full font-mono font-semibold whitespace-nowrap uppercase',
        size === 'md'
          ? 'px-2.5 py-1 text-[11px] tracking-[1px]'
          : 'px-[7px] py-0.5 text-[10px] tracking-[1px]',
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
    dot: 'bg-sea-mid ring-[3px] ring-sea-mid/30 motion-safe:animate-pulse',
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

export function statusLabel(status?: string) {
  return statusStyles[(status as EnrichmentStatus) ?? 'new']?.label ?? 'New'
}

export function StatusBadge({ status }: { status?: string }) {
  const s =
    statusStyles[(status as EnrichmentStatus) ?? 'new'] ?? statusStyles.new
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap',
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

/** `confidence={null}` renders the "—" cell for a fact with no source. */
export function ConfidenceBadge({
  confidence,
  suffix,
}: {
  confidence: Confidence | null | undefined
  suffix?: string
}) {
  const c = confidence ? confidenceStyles[confidence] : undefined
  return (
    <span
      className={cx(
        'rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[0.5px] whitespace-nowrap',
        c ? c.cls : 'border border-line bg-surface text-ink-3',
      )}
    >
      {c ? c.label : '—'}
      {c && suffix ? ` ${suffix}` : null}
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

/** Inline inferred marker for places a chip doesn't fit, e.g. facet labels. */
export function InferredText({ children }: { children: React.ReactNode }) {
  return (
    <span className="border-b border-dashed border-plum text-plum-ink">
      {children}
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

export type GroupColor = 'sea' | 'sun' | 'leaf' | 'clay' | 'plum' | 'ink'

const groupColorClasses: Record<GroupColor, string> = {
  sea: 'bg-sea-tint text-sea border border-sea/25',
  sun: 'bg-sun-tint text-sun-ink border border-sun/40',
  leaf: 'bg-leaf-tint text-leaf-ink border border-leaf-line',
  clay: 'bg-clay-tint text-clay-ink border border-clay-line',
  plum: 'bg-plum/10 text-plum-ink border border-plum/30',
  ink: 'bg-cream text-ink-2 border border-line-strong',
}

export function GroupBadge({
  name,
  color = 'sea',
}: {
  name: string
  color?: GroupColor
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold tracking-[0.5px]',
        groupColorClasses[color] ?? groupColorClasses.sea,
      )}
    >
      {name}
    </span>
  )
}

export function PronounBadge({ pronouns }: { pronouns: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-line-strong bg-paper px-2.5 py-0.5 font-mono text-[11px] font-medium text-ink-2">
      {pronouns}
    </span>
  )
}

export function AliasChip({ alias }: { alias: string }) {
  return (
    <span className="inline-flex items-center rounded-full bg-cream px-2.5 py-0.5 text-xs font-medium text-ink-2">
      aka {alias}
    </span>
  )
}

export function KindPill({ kind }: { kind: string }) {
  return (
    <span
      className={cx(
        'rounded-full px-[9px] py-[3px] font-mono text-[11px] font-semibold tracking-[1px] uppercase',
        kind === 'talked' || kind === 'met' || kind === 'panel'
          ? 'bg-leaf-tint text-leaf-ink'
          : 'bg-cream text-ink-2',
      )}
    >
      {kind}
    </span>
  )
}

export function CountChip({
  tone,
  children,
}: {
  tone: 'clay' | 'sun'
  children: React.ReactNode
}) {
  return (
    <span
      className={cx(
        'rounded-full px-2.5 py-[3px] font-mono text-[13px] font-semibold',
        tone === 'clay'
          ? 'bg-clay-tint text-clay-ink'
          : 'bg-sun-tint text-sun-ink',
      )}
    >
      {children}
    </span>
  )
}

/** Solid count bubble on the Review Queue pill; the pill's label carries the number for AT. */
export function QueueCount({ count }: { count: number | null }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-sun px-1.5 font-mono text-xs font-semibold text-ink"
    >
      {count ?? '–'}
    </span>
  )
}

export function VerifiedPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-leaf-tint px-2.5 py-1 text-xs font-semibold text-leaf-ink">
      <svg
        aria-hidden="true"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M5 12l5 5L20 7" />
      </svg>
      {children}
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
        'inline-flex items-center gap-1.5 rounded-full text-[13px] font-semibold whitespace-nowrap',
        variant === 'outlined' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5',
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
            'shrink-0 font-mono text-[10px] font-semibold tracking-[1.5px] uppercase',
            hook ? 'text-sun-ink' : 'text-ink-3',
          )}
        >
          Hook
        </span>
        <span
          className={cx(
            'text-sm leading-5 font-medium',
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
      <span className="font-mono text-[11px] font-semibold tracking-[1.5px] text-sun-ink uppercase">
        Jack's hook
      </span>
      <p className="m-0 font-display text-[17px] leading-[23px] font-semibold text-ink">
        {hook ?? (
          <span className="font-sans text-sm font-normal text-ink-3">
            No hook yet.
          </span>
        )}
      </p>
    </div>
  )
}

export type BannerTone = 'info' | 'alert' | 'neutral'

export function AgentBanner({
  tone = 'info',
  busy = false,
  title,
  children,
  linkLabel = 'Review →',
  showLink = true,
}: {
  /** info = running/finished, alert = stopped or failed, neutral = AI not configured */
  tone?: BannerTone
  /** Pulses the status dot while an agent is still running. */
  busy?: boolean
  title: React.ReactNode
  children?: React.ReactNode
  linkLabel?: string
  showLink?: boolean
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
        'flex flex-wrap items-center justify-between gap-x-3 rounded-card px-4 py-3',
        tones[tone],
      )}
    >
      <div className="flex min-w-0 flex-[1_1_320px] items-center gap-3 py-1">
        {busy ? (
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full bg-sea-mid ring-4 ring-sea-mid/25 motion-safe:animate-pulse"
          />
        ) : null}
        <span className="min-w-0 text-sm leading-5 break-words whitespace-pre-line">
          <strong className="font-semibold">{title}</strong> {children}
        </span>
      </div>
      {showLink ? (
        <Link
          to="/review"
          className={cx(
            'inline-flex min-h-11 items-center text-sm font-semibold',
            tone === 'alert' ? 'text-clay-ink' : 'text-sea',
          )}
        >
          {linkLabel}
        </Link>
      ) : null}
    </div>
  )
}

export const AI_OFF_REASON =
  "AI isn't configured. Set ANTHROPIC_API_KEY to turn on Snoop, Enrich and Refresh."

export function AiOffBanner({ children }: { children?: React.ReactNode }) {
  return (
    <AgentBanner tone="neutral" title="AI isn't configured." showLink={false}>
      {children ??
        'Adding, logging and search still work. Snoop is off until ANTHROPIC_API_KEY is set.'}
    </AgentBanner>
  )
}

export function NotInCrmCallout({
  name,
  onSnoop,
  onAddNote,
  noteOpen,
  snoopDisabled,
  children,
}: {
  name: string
  onSnoop: () => void
  onAddNote: () => void
  noteOpen?: boolean
  snoopDisabled?: boolean
  /** The inline "Add a note" form, rendered when `noteOpen`. */
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 rounded-card bg-sun-tint p-[18px]">
      <div className="flex flex-col gap-1">
        <span className="font-mono text-[11px] font-semibold tracking-[1.5px] text-sun-ink uppercase">
          Not in PRM ({name})
        </span>
        <p className="m-0 text-base leading-6">
          There is no card for this name, so there is nothing to report. No
          guess was made.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={onSnoop}
          disabled={snoopDisabled}
          disabledReason={AI_OFF_REASON}
        >
          Snoop the web for this
        </Button>
        <Button variant="outline" onClick={onAddNote} aria-expanded={noteOpen}>
          Add a note
        </Button>
      </div>
      {noteOpen ? children : null}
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
  title = "Couldn't load.",
  message,
  onRetry,
}: {
  title?: string
  message: string
  onRetry: () => void
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-clay px-3.5 py-3"
    >
      <span className="text-sm text-clay-ink">
        <strong className="font-semibold">{title}</strong> {message}
      </span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        'flex gap-2.5 rounded-card border border-line bg-surface p-5',
        className,
      )}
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

export function SkeletonList({
  count = 3,
  label = 'Loading…',
  className,
}: {
  count?: number
  label?: string
  className?: string
}) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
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
    (parts[0]?.[0] ?? '') +
    (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')
  ).toUpperCase()
}

function hash(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

export type AvatarSize = 44 | 48 | 52 | 56 | 160

export function Avatar({
  name,
  photoUrl,
  size = 56,
}: {
  name: string
  photoUrl?: string | null
  size?: AvatarSize
}) {
  const dims: Record<AvatarSize, string> = {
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
        aria-hidden="true"
        className={cx('shrink-0 bg-cream object-cover', dims[size])}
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
