/**
 * Headline-first person displays: grid card (/people), speaker row (/events/:id),
 * and cited mini card (/ask). All three lead with avatar + headline; the name is secondary.
 * Swap <a href> for TanStack Router's <Link to="/people/$id" params={{ id }}>.
 */
import * as React from 'react'
import {
  Avatar,
  HookCallout,
  InterestChip,
  StatusBadge,
  TagChip,
  TalkedIndicator,
  TierBadge,
  type EnrichmentStatus,
  type Tier,
} from './ui'

export type PersonSummary = {
  id: string
  name: string
  photoUrl?: string | null
  headline?: string | null
  organisation?: string | null
  location?: string | null
  tags: string[]
  interests: string[]
  tier: Tier
  enrichmentStatus: EnrichmentStatus
  interactionCount: number
  lastContact?: string | null // YYYY-MM-DD
}

/** "Name · Organisation · Location", skipping missing parts. */
export function personMeta(
  p: Pick<PersonSummary, 'name' | 'organisation' | 'location'>,
) {
  return [p.name, p.organisation, p.location].filter(Boolean).join(' · ')
}

/** Headline fallback while a card has no headline yet. */
export function headlineOf(
  p: Pick<PersonSummary, 'headline' | 'enrichmentStatus'>,
  hint?: string,
) {
  if (p.headline) return p.headline
  if (p.enrichmentStatus === 'enriching')
    return hint ? `Researching… hint: ${hint}` : 'Researching…'
  if (p.enrichmentStatus === 'needs-disambiguation')
    return 'More than one public profile matches this name'
  return 'No headline yet'
}

export function PersonCard({
  person,
  href,
}: {
  person: PersonSummary
  href: string
}) {
  return (
    <article className="flex flex-col gap-3.5 rounded-card border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start gap-3.5">
        <Avatar name={person.name} photoUrl={person.photoUrl} />
        <div className="flex min-w-0 flex-col gap-1.5">
          <h2 className="m-0 font-display text-[19px] font-bold leading-[25px] tracking-[-0.1px]">
            <a href={href} className="text-ink no-underline hover:underline">
              {headlineOf(person)}
            </a>
          </h2>
          <p className="m-0 text-[13px] leading-[18px] text-ink-3">
            {personMeta(person)}
          </p>
        </div>
      </div>
      {person.tags.length + person.interests.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {person.tags.map((t) => (
            <TagChip key={t} tag={t} />
          ))}
          {person.interests.map((i) => (
            <InterestChip key={i}>{i}</InterestChip>
          ))}
        </div>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <TierBadge tier={person.tier} />
        <StatusBadge status={person.enrichmentStatus} />
        <span className="ml-auto">
          <TalkedIndicator
            variant="text"
            count={person.interactionCount}
            lastDate={person.lastContact ?? undefined}
          />
        </span>
      </div>
    </article>
  )
}

export function SpeakerRow({
  person,
  href,
  talkTitle,
  hook,
}: {
  person: PersonSummary
  href: string
  talkTitle?: string | null
  hook?: string | null
}) {
  return (
    <article className="flex flex-wrap items-start gap-x-5 gap-y-4 rounded-card border border-line bg-surface px-5 py-[18px]">
      <Avatar name={person.name} photoUrl={person.photoUrl} size={52} />
      <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-1.5">
        <h3 className="m-0 font-display text-[19px] font-bold leading-[25px]">
          <a href={href} className="text-ink no-underline hover:underline">
            {headlineOf(person)}
          </a>
        </h3>
        <p className="m-0 text-[13px] text-ink-3">{personMeta(person)}</p>
        <p className="m-0 text-sm text-ink-2">
          {talkTitle ? `“${talkTitle}”` : 'Talk not matched'}
        </p>
        <div className="mt-1">
          <HookCallout size="inline" hook={hook} />
        </div>
      </div>
      <div className="flex flex-[1_1_160px] flex-col items-end gap-2">
        <TalkedIndicator
          count={person.interactionCount}
          lastDate={person.lastContact ?? undefined}
        />
        <a
          href={href}
          className="inline-flex min-h-10 items-center text-[13px] font-semibold text-sea"
        >
          Open card →
        </a>
      </div>
    </article>
  )
}

export function CitedPersonCard({
  person,
  href,
}: {
  person: PersonSummary
  href: string
}) {
  return (
    <a
      href={href}
      className="flex items-start gap-3 rounded-[10px] border border-line bg-paper p-3 text-ink no-underline hover:border-line-strong"
    >
      <Avatar name={person.name} photoUrl={person.photoUrl} size={44} />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-1.5">
          <TierBadge tier={person.tier} />
          <span className="text-xs text-ink-3">{person.name}</span>
        </span>
        <span className="font-display text-[15px] font-bold leading-5">
          {headlineOf(person)}
        </span>
      </span>
    </a>
  )
}
