/**
 * Headline-first person displays:
 * grid card (/people), speaker row (/groups/$id & /events/$id), and cited mini card (/ask).
 * All three lead with avatar + headline; the name, pronouns, and AKAs are secondary.
 */
import { Link } from '@tanstack/react-router'
import {
  Avatar,
  GroupBadge,
  HookCallout,
  InterestChip,
  PronounBadge,
  StatusBadge,
  TagChip,
  TalkedIndicator,
  TierBadge,
} from './ui'
import type { GroupColor } from './ui'

export interface PersonGroupRef {
  id: string
  name: string
  color?: GroupColor
}

export interface PersonSummary {
  id: string
  name: string
  aliases?: Array<string>
  pronouns?: string | null
  photoUrl?: string | null
  headline?: string | null
  organisation?: string | null
  location?: string | null
  groups?: Array<PersonGroupRef>
  tags: Array<string>
  interests: Array<string>
  tier?: string
  enrichmentStatus?: string
  interactionCount: number
  /** YYYY-MM-DD */
  lastContact?: string | null
}

/** "Name (pronouns) · aka ... · Organisation · Location", skipping missing parts. */
export function personMeta(
  p: Pick<
    PersonSummary,
    'name' | 'aliases' | 'pronouns' | 'organisation' | 'location'
  >,
) {
  const nameWithPronouns = p.pronouns ? `${p.name} (${p.pronouns})` : p.name
  const akaPart =
    p.aliases && p.aliases.length > 0
      ? `aka ${p.aliases.slice(0, 2).join(', ')}`
      : null
  return [nameWithPronouns, akaPart, p.organisation, p.location]
    .filter(Boolean)
    .join(' · ')
}

/** Headline fallback while a card has no headline yet. */
export function headlineOf(
  p: Pick<PersonSummary, 'headline' | 'enrichmentStatus'>,
) {
  if (p.headline) return p.headline
  if (p.enrichmentStatus === 'enriching') return 'Researching…'
  if (p.enrichmentStatus === 'needs-disambiguation')
    return 'More than one public profile matches this name'
  return 'No headline yet'
}

export function PersonCard({ person }: { person: PersonSummary }) {
  const groupRefs = person.groups ?? []
  return (
    <article className="flex h-full flex-col gap-3.5 rounded-card border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start gap-3.5">
        <Avatar name={person.name} photoUrl={person.photoUrl} />
        <div className="flex min-w-0 flex-col gap-1.5">
          <h2 className="m-0 font-display text-[19px] leading-[25px] font-bold tracking-[-0.1px]">
            <Link
              to="/people/$id"
              params={{ id: person.id }}
              className="text-ink no-underline hover:underline"
            >
              {headlineOf(person)}
            </Link>
          </h2>
          <p className="m-0 text-[13px] leading-[18px] text-ink-3">
            {personMeta(person)}
          </p>
        </div>
      </div>
      {groupRefs.length + person.tags.length + person.interests.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {groupRefs.map((g) => (
            <GroupBadge key={g.id} name={g.name} color={g.color} />
          ))}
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
  talkTitle,
  hook,
}: {
  person: PersonSummary
  talkTitle?: string | null
  hook?: string | null
}) {
  return (
    <article className="flex flex-wrap items-start gap-x-5 gap-y-4 rounded-card border border-line bg-surface px-5 py-[18px]">
      <Avatar name={person.name} photoUrl={person.photoUrl} size={52} />
      <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-1.5">
        <h3 className="m-0 font-display text-[19px] leading-[25px] font-bold">
          <Link
            to="/people/$id"
            params={{ id: person.id }}
            className="text-ink no-underline hover:underline"
          >
            {headlineOf(person)}
          </Link>
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <p className="m-0 text-[13px] text-ink-3">{personMeta(person)}</p>
          {person.pronouns ? (
            <PronounBadge pronouns={person.pronouns} />
          ) : null}
        </div>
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
        <Link
          to="/people/$id"
          params={{ id: person.id }}
          className="inline-flex min-h-10 items-center text-[13px] font-semibold text-sea"
        >
          Open card →
        </Link>
      </div>
    </article>
  )
}

export function CitedPersonCard({ person }: { person: PersonSummary }) {
  return (
    <Link
      to="/people/$id"
      params={{ id: person.id }}
      className="flex items-start gap-3 rounded-[10px] border border-line bg-paper p-3 text-ink no-underline hover:border-line-strong hover:text-ink"
    >
      <Avatar name={person.name} photoUrl={person.photoUrl} size={44} />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <TierBadge tier={person.tier} size="sm" />
          <span className="truncate text-xs text-ink-3">{person.name}</span>
        </span>
        <span className="font-display text-[15px] leading-5 font-bold">
          {headlineOf(person)}
        </span>
      </span>
    </Link>
  )
}
