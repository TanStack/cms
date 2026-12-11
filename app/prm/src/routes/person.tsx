/**
 * `/people/$id` — the person card (§6).
 *
 * Displays:
 * - Photo + What they do (`headline`) as the hero header, then Name, pronouns,
 *   AKAs (`aliases`), & Org/Role
 * - Group & Event badges (`person.groups`) with quick assignment
 * - Personal contact details (`email`, `phone`, `birthday`, `address`) with
 *   tap-to-call/email links and inline editing (human-only, never AI-written)
 * - Every enriched field with its provenance badge (`high`, `medium`,
 *   `low / inferred`) or "no source — added by {user}" / "no source — inferred"
 * - Interests always labelled inferred
 * - Event roles & talks + conversation hooks
 * - Interaction timeline ("have I talked with X?") + one-tap **Log interaction**
 * - Deep-snoop Markdown `notes` + one-tap **Enrich** button
 * - Field provenance table listing every `personSource` row for this person
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useMemo, useState } from 'react'
import { Markdown, useCmsAi, useCmsAuth } from '@tanstack/cms-ui-react'
import { agentChat } from '@tanstack/cms-api/start'
import {
  eventRolesCollection,
  eventsCollection,
  groupsCollection,
  interactionsCollection,
  organisationsCollection,
  peopleCollection,
  personSourcesCollection,
  talksCollection,
} from '../db'
import { INTERACTION_KIND_OPTIONS } from '../collections'
import {
  AppShell,
  PageMain,
  notifyReviewChanged,
} from '../components/app-shell'
import {
  AI_OFF_REASON,
  AgentBanner,
  AiOffBanner,
  AliasChip,
  Avatar,
  Button,
  Card,
  ConfidenceBadge,
  EmptyState,
  ErrorState,
  Eyebrow,
  GroupBadge,
  HookCallout,
  InterestChip,
  KindPill,
  PronounBadge,
  SkeletonList,
  StatusBadge,
  TalkedIndicator,
  TierBadge,
  buttonClass,
  cx,
  fieldClass,
  fieldLabelClass,
} from '../components/ui'
import type { BannerTone } from '../components/ui'
import { displayUrl, formatDate } from '../format'
import { usePrmInstance } from '../instance-context'

export const Route = createFileRoute('/people/$id')({
  component: PersonDetailPage,
})

const TRACKED_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'headline', label: 'What they do' },
  { key: 'aliases', label: 'AKAs' },
  { key: 'pronouns', label: 'Pronouns' },
  { key: 'org', label: 'Organisation' },
  { key: 'role', label: 'Role' },
  { key: 'location', label: 'Location' },
  { key: 'website', label: 'Personal site' },
  { key: 'github', label: 'GitHub' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'bluesky', label: 'Bluesky' },
  { key: 'xHandle', label: 'X (stored fact)' },
  { key: 'interests', label: 'Interests' },
  { key: 'notes', label: 'Deep-snoop notes' },
]

const INFERRED_FIELDS = new Set(['interests'])

interface Banner {
  tone: BannerTone
  busy?: boolean
  title: string
  body: string
}

/** Split the fixed `## Heading` notes structure (§5.6) into sections. */
function splitNotes(notes: string) {
  const sections: Array<{ title: string | null; body: string }> = []
  let current: { title: string | null; lines: Array<string> } = {
    title: null,
    lines: [],
  }
  for (const line of notes.split('\n')) {
    const heading = /^#{1,3}\s+(.+?)\s*$/.exec(line)
    if (heading) {
      if (current.title || current.lines.join('').trim()) {
        sections.push({
          title: current.title,
          body: current.lines.join('\n').trim(),
        })
      }
      current = { title: heading[1]!, lines: [] }
    } else {
      current.lines.push(line)
    }
  }
  if (current.title || current.lines.join('').trim()) {
    sections.push({
      title: current.title,
      body: current.lines.join('\n').trim(),
    })
  }
  return sections
}

function listItems(body: string) {
  return body
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
}

const markdownBody =
  'min-w-0 [&_a]:text-sea [&_code]:font-mono [&_code]:text-[13px] [&_li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:m-0 [&_p+p]:mt-2 [&_ul]:list-disc [&_ul]:pl-5'

function PersonDetailPage() {
  const { id } = Route.useParams()
  const ai = useCmsAi()
  const { user } = useCmsAuth()
  const instance = usePrmInstance()
  const userName = user?.name ?? user?.email ?? 'Jack'

  const {
    data: people,
    collection: peopleQuery,
    isLoading,
    isLoadingError,
    isSyncError,
  } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })
  const { data: groups } = useLiveQuery({
    query: (q) => q.from({ g: groupsCollection }),
  })
  const { data: eventRoles } = useLiveQuery({
    query: (q) => q.from({ r: eventRolesCollection }),
  })
  const { data: talks } = useLiveQuery({
    query: (q) => q.from({ t: talksCollection }),
  })
  const { data: events } = useLiveQuery({
    query: (q) => q.from({ e: eventsCollection }),
  })
  const { data: interactions } = useLiveQuery({
    query: (q) => q.from({ i: interactionsCollection }),
  })
  const { data: sources } = useLiveQuery({
    query: (q) => q.from({ s: personSourcesCollection }),
  })

  const person = useMemo(
    () => people.find((p) => String(p.id) === id),
    [people, id],
  )
  const org = useMemo(
    () => orgs.find((o) => String(o.id) === String(person?.org ?? '')),
    [orgs, person],
  )

  const combinedRolesAndTalks = useMemo(() => {
    const items: Array<{
      id: string
      title: string
      role?: string
      hook?: string
      groupId?: string
      groupName?: string
      startsAt?: string
    }> = []
    const seenKeys = new Set<string>()
    for (const r of eventRoles) {
      if (String(r.person) !== id) continue
      const grp = groups.find((g) => String(g.id) === String(r.group))
      const ev = events.find((e) => String(e.id) === String(r.group))
      const key = `${r.group}:${r.title ?? ''}`
      seenKeys.add(key)
      items.push({
        id: String(r.id),
        title: r.title || r.role || 'Participant',
        role: r.role,
        hook: r.hook,
        groupId: String(r.group),
        groupName: grp?.name ?? ev?.name,
        startsAt: grp?.startsAt ?? ev?.startsAt,
      })
    }
    for (const t of talks) {
      if (String(t.speaker) !== id) continue
      const key = `${t.event}:${t.title}`
      if (seenKeys.has(key)) continue
      const grp = groups.find((g) => String(g.id) === String(t.event))
      const ev = events.find((e) => String(e.id) === String(t.event))
      items.push({
        id: String(t.id),
        title: t.title,
        role: 'speaker',
        hook: t.hook,
        groupId: String(t.event),
        groupName: grp?.name ?? ev?.name,
        startsAt: grp?.startsAt ?? ev?.startsAt,
      })
    }
    return items
  }, [eventRoles, talks, groups, events, id])

  const personInteractions = useMemo(
    () =>
      interactions
        .filter((i) => String(i.person) === id)
        .sort((a, b) => (a.date < b.date ? 1 : -1)),
    [interactions, id],
  )
  const personSources = useMemo(
    () => sources.filter((s) => String(s.person) === id),
    [sources, id],
  )
  const sourceByField = useMemo(() => {
    const map = new Map<string, (typeof personSources)[number]>()
    for (const s of personSources) {
      map.set(s.field, s)
    }
    return map
  }, [personSources])

  const [kind, setKind] =
    useState<(typeof INTERACTION_KIND_OPTIONS)[number]>('talked')
  const [summary, setSummary] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [interactionGroup, setInteractionGroup] = useState('')
  const [enriching, setEnriching] = useState(false)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [editingDetails, setEditingDetails] = useState(false)
  const [aliasesDraft, setAliasesDraft] = useState('')
  const [pronounsDraft, setPronounsDraft] = useState('')
  const [emailDraft, setEmailDraft] = useState('')
  const [phoneDraft, setPhoneDraft] = useState('')
  const [birthdayDraft, setBirthdayDraft] = useState('')
  const [addressDraft, setAddressDraft] = useState('')

  if (isLoadingError || isSyncError) {
    return (
      <AppShell active="people">
        <PageMain>
          <ErrorState
            title="Couldn't load this card."
            message="The CMS didn't respond."
            onRetry={() => {
              void (
                isLoadingError
                  ? peopleQuery.reload()
                  : peopleCollection.utils.refetch()
              ).catch(() => {})
            }}
          />
        </PageMain>
      </AppShell>
    )
  }

  if (isLoading) {
    return (
      <AppShell active="people">
        <PageMain className="gap-5 pt-7 sm:pt-7">
          <SkeletonList
            count={3}
            label="Loading person card…"
            className="flex flex-col gap-5"
          />
        </PageMain>
      </AppShell>
    )
  }

  if (!person) {
    return (
      <AppShell active="people">
        <PageMain>
          <EmptyState title={`Not in the PRM: ${id}`}>
            The card may have been merged or removed.{' '}
            <Link to="/people">All people →</Link>
          </EmptyState>
        </PageMain>
      </AppShell>
    )
  }

  const firstName = person.name.split(' ')[0] ?? person.name
  const personGroupIds = Array.isArray(person.groups) ? person.groups : []
  const personGroups = groups.filter((g) =>
    personGroupIds.includes(String(g.id)),
  )

  function openEditDetails() {
    if (!person) return
    setAliasesDraft((person.aliases ?? []).join(', '))
    setPronounsDraft(person.pronouns ?? '')
    setEmailDraft(person.email ?? '')
    setPhoneDraft(person.phone ?? '')
    setBirthdayDraft(person.birthday ?? '')
    setAddressDraft(person.address ?? '')
    setEditingDetails(true)
  }

  async function handleSaveDetails(e: React.FormEvent) {
    e.preventDefault()
    const aliases = aliasesDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    await peopleCollection.update(id, (draft) => {
      draft.aliases = aliases
      draft.aliasesText = aliases.join(' · ')
      draft.pronouns = pronounsDraft.trim() || undefined
      draft.email = emailDraft.trim() || undefined
      draft.phone = phoneDraft.trim() || undefined
      draft.birthday = birthdayDraft.trim() || undefined
      draft.address = addressDraft.trim() || undefined
    })
    setEditingDetails(false)
  }

  async function toggleGroupMembership(groupId: string) {
    const current = Array.isArray(person?.groups) ? person.groups : []
    const next = current.includes(groupId)
      ? current.filter((g) => g !== groupId)
      : [...current, groupId]
    await peopleCollection.update(id, (draft) => {
      draft.groups = next
    })
  }

  function handleLogInteraction(e: React.FormEvent) {
    e.preventDefault()
    const clean = summary.trim()
    if (!clean) return
    const today = new Date().toISOString().slice(0, 10)
    const interactionId = `int-${id}-${Date.now().toString(36)}`
    interactionsCollection.insert({
      id: interactionId,
      person: id,
      date: today,
      kind,
      summary: clean,
      ...(followUp.trim() ? { followUp: followUp.trim() } : {}),
      ...(interactionGroup ? { group: interactionGroup } : {}),
      loggedBy: userName,
      published: true,
    })
    peopleCollection.update(id, (draft) => {
      draft.lastContactAt = today
    })
    setSummary('')
    setFollowUp('')
  }

  async function handleEnrich(depth: 'deep' | 'refresh' = 'deep') {
    if (!person) return
    setEnriching(true)
    setBanner({
      tone: 'info',
      busy: true,
      title: depth === 'deep' ? 'Deep Snoop running.' : 'Refresh running.',
      body:
        depth === 'deep'
          ? instance.approvalRequired
            ? 'Budget $1.00. Findings land in Review; nothing is saved until you approve it.'
            : 'Budget $1.00. Gathering public sources and provenance.'
          : 'Diff-only, budget $0.25. Only changed fields are proposed.',
    })
    try {
      const res = await agentChat({
        data: {
          agent: 'enrich',
          messages: [
            {
              role: 'user',
              content:
                depth === 'deep'
                  ? `Deep-snoop enrich "${person.name}" (id: "${id}", current headline: "${person.headline}"). Gather public sources, write the §5.6 notes structure, and stage field updates + personSource rows into /review.`
                  : `Refresh-tier diff-only re-enrichment for "${person.name}" (id: "${id}", enrichedAt: "${person.enrichedAt ?? 'never'}"). Propose only changed fields and new personSource rows.`,
            },
          ],
        },
      })
      setBanner({
        tone: 'info',
        title: depth === 'deep' ? 'Deep Snoop finished.' : 'Refresh finished.',
        body: res.reply,
      })
    } catch (err) {
      setBanner({
        tone: 'alert',
        title: depth === 'deep' ? 'Snoop stopped.' : 'Refresh stopped.',
        body:
          err instanceof Error
            ? err.message
            : 'Enrichment requires ANTHROPIC_API_KEY (and EXA_API_KEY for live web search).',
      })
    } finally {
      setEnriching(false)
      notifyReviewChanged()
      void peopleCollection.utils.refetch()
      void personSourcesCollection.utils.refetch()
    }
  }

  const githubHandle = person.github?.replace(/^@/, '')
  const blueskyHandle = person.bluesky?.replace(/^@/, '')
  const publicLinks: Array<{ label: string; href?: string }> = [
    { label: 'Website', href: person.website },
    {
      label: 'GitHub',
      href: githubHandle ? `https://github.com/${githubHandle}` : undefined,
    },
    { label: 'LinkedIn', href: person.linkedin },
    {
      label: 'Bluesky',
      href: blueskyHandle
        ? `https://bsky.app/profile/${blueskyHandle}`
        : undefined,
    },
  ]

  const notesSource = sourceByField.get('notes')
  const noteSections = person.notes ? splitNotes(person.notes) : []
  const roleLine = [
    [person.role, org ? `@ ${org.name}` : null].filter(Boolean).join(' '),
    person.location,
  ].filter(Boolean)

  return (
    <AppShell active="people">
      <PageMain className="gap-5 pt-7 sm:pt-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/people"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-2 no-underline"
          >
            ← All people
          </Link>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={enriching || !ai.text}
              disabledReason={ai.text ? undefined : AI_OFF_REASON}
              onClick={() => void handleEnrich('deep')}
              meta="$1.00 budget"
            >
              {enriching ? 'Snooping…' : 'Enrich (Deep Snoop)'}
            </Button>
            <Button
              variant="secondary"
              disabled={enriching || !ai.text}
              disabledReason={ai.text ? undefined : AI_OFF_REASON}
              onClick={() => void handleEnrich('refresh')}
              meta="$0.25"
            >
              Refresh diff
            </Button>
            <Link
              to="/edit/$collection/$id"
              params={{ collection: 'person', id }}
              className={buttonClass('outline', 'md', 'px-4 font-medium')}
            >
              Edit in CMS
            </Link>
          </div>
        </div>

        {!ai.text ? <AiOffBanner /> : null}

        {banner ? (
          <AgentBanner
            tone={banner.tone}
            busy={banner.busy}
            title={banner.title}
            linkLabel="Review staged diff →"
            showLink={instance.approvalRequired}
          >
            {banner.body}
          </AgentBanner>
        ) : null}

        <Card
          aria-label="Profile"
          className="flex flex-wrap gap-6 p-5 sm:gap-8 sm:p-8"
        >
          <Avatar name={person.name} photoUrl={person.photo} size={160} />
          <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <TierBadge tier={person.tier} />
              <StatusBadge status={person.enrichmentStatus} />
              <TalkedIndicator
                variant="outlined"
                count={personInteractions.length}
                lastDate={personInteractions[0]?.date}
              />
              {person.pronouns ? (
                <PronounBadge pronouns={person.pronouns} />
              ) : null}
              {(person.aliases ?? []).map((alias) => (
                <AliasChip key={alias} alias={alias} />
              ))}
            </div>
            <h1 className="m-0 max-w-[820px] font-display text-[28px] leading-8 font-bold tracking-[-0.4px] break-words sm:text-[40px] sm:leading-[46px] sm:tracking-[-0.5px]">
              {person.headline}
            </h1>
            <p className="m-0 text-base leading-6 text-ink-2">
              <strong className="font-semibold text-ink">{person.name}</strong>
              {roleLine.length > 0 ? ` · ${roleLine.join(' · ')}` : ''}
            </p>

            {(person.email ||
              person.phone ||
              person.birthday ||
              person.address) && (
              <div className="flex flex-wrap items-center gap-2 rounded-field border border-line bg-paper px-3.5 py-2.5 text-xs text-ink-2">
                {person.phone && (
                  <a
                    href={`tel:${person.phone}`}
                    className="font-mono font-semibold text-sea no-underline hover:underline"
                  >
                    📞 {person.phone}
                  </a>
                )}
                {person.email && (
                  <a
                    href={`mailto:${person.email}`}
                    className="font-mono font-semibold text-sea no-underline hover:underline"
                  >
                    ✉ {person.email}
                  </a>
                )}
                {person.birthday && (
                  <span className="font-mono">🎂 {person.birthday}</span>
                )}
                {person.address && <span>📍 {person.address}</span>}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {personGroups.map((g) => (
                <Link
                  key={String(g.id)}
                  to="/groups/$id"
                  params={{ id: String(g.id) }}
                  className="no-underline"
                >
                  <GroupBadge name={g.name} color={g.color ?? 'sea'} />
                </Link>
              ))}
              <button
                type="button"
                onClick={openEditDetails}
                className="inline-flex min-h-8 cursor-pointer items-center rounded-full border border-line-strong bg-paper px-3 text-xs font-semibold text-ink-2 hover:text-ink"
              >
                {editingDetails
                  ? 'Editing details…'
                  : '+ AKAs, pronouns, groups & contact'}
              </button>
            </div>

            {editingDetails && (
              <form
                onSubmit={handleSaveDetails}
                className="flex flex-col gap-3 rounded-field border border-line bg-paper p-4"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>
                      AKAs / nicknames (comma-separated)
                    </span>
                    <input
                      type="text"
                      value={aliasesDraft}
                      onChange={(e) => setAliasesDraft(e.target.value)}
                      placeholder="Evgeny, Gene"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Pronouns</span>
                    <input
                      type="text"
                      value={pronounsDraft}
                      onChange={(e) => setPronounsDraft(e.target.value)}
                      placeholder="he/him, she/her, they/them"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>
                      Phone (manual only, never AI-collected)
                    </span>
                    <input
                      type="tel"
                      value={phoneDraft}
                      onChange={(e) => setPhoneDraft(e.target.value)}
                      placeholder="+1 555-0100"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>
                      Email (manual only, never AI-collected)
                    </span>
                    <input
                      type="email"
                      value={emailDraft}
                      onChange={(e) => setEmailDraft(e.target.value)}
                      placeholder="name@example.com"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>
                      Birthday (YYYY-MM-DD or MM-DD)
                    </span>
                    <input
                      type="text"
                      value={birthdayDraft}
                      onChange={(e) => setBirthdayDraft(e.target.value)}
                      placeholder="11-05"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Address</span>
                    <input
                      type="text"
                      value={addressDraft}
                      onChange={(e) => setAddressDraft(e.target.value)}
                      placeholder="City or street address"
                      className={fieldClass}
                    />
                  </label>
                </div>

                {groups.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className={fieldLabelClass}>
                      Groups &amp; events membership
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {groups.map((g) => {
                        const gid = String(g.id)
                        const active = personGroupIds.includes(gid)
                        return (
                          <button
                            key={gid}
                            type="button"
                            onClick={() => void toggleGroupMembership(gid)}
                            className={cx(
                              'min-h-8 cursor-pointer rounded-full border px-3 text-xs font-semibold',
                              active
                                ? 'border-ink bg-ink text-paper'
                                : 'border-line bg-surface text-ink-2',
                            )}
                          >
                            {active ? '✓ ' : '+ '}
                            {g.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditingDetails(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm">
                    Save details
                  </Button>
                </div>
              </form>
            )}

            <div className="flex flex-wrap gap-2">
              {publicLinks.map((l) =>
                l.href ? (
                  <a
                    key={l.label}
                    href={l.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-medium text-sea no-underline hover:border-line-strong"
                  >
                    {l.label} ↗
                  </a>
                ) : (
                  <span
                    key={l.label}
                    className="inline-flex min-h-9 items-center rounded-full border border-dashed border-field px-3 text-[13px] text-ink-3"
                  >
                    No {l.label} found
                  </span>
                ),
              )}
              {person.xHandle ? (
                <span
                  title="Stored as a fact only. X is never used as a source."
                  className="inline-flex min-h-9 items-center rounded-full border border-line px-3 text-[13px] text-ink-2"
                >
                  X {person.xHandle}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] font-medium tracking-[1.5px] text-ink-3 uppercase">
                Interests
              </span>
              {person.interests && person.interests.length > 0 ? (
                person.interests.map((interest) => (
                  <InterestChip key={interest}>{interest}</InterestChip>
                ))
              ) : (
                <span className="text-[13px] text-ink-3 italic">
                  None inferred from public sources yet.
                </span>
              )}
            </div>
          </div>
        </Card>

        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
            <section
              aria-labelledby="notes-h"
              className="flex flex-col gap-[18px] rounded-card border border-line bg-surface p-5 sm:p-7"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <Eyebrow className="text-[11px]">
                    {person.enrichedAt
                      ? `Written by agent · approved ${person.enrichedAt}`
                      : 'Not enriched yet'}
                  </Eyebrow>
                  <h2
                    id="notes-h"
                    className="m-0 font-display text-2xl leading-[29px] font-bold"
                  >
                    Deep-Snoop notes &amp; conversation starters
                  </h2>
                </div>
                {notesSource ? (
                  <ConfidenceBadge
                    confidence={notesSource.confidence}
                    suffix={
                      notesSource.confidence === 'low'
                        ? undefined
                        : 'CONFIDENCE'
                    }
                  />
                ) : person.notes ? (
                  <span className="font-mono text-xs text-ink-3">
                    no source — inferred
                  </span>
                ) : null}
              </div>
              {noteSections.length > 0 ? (
                <div className="flex flex-col gap-[18px] text-[15px] leading-6 text-ink">
                  {noteSections.map((s, i) =>
                    s.title && /conversation starters/i.test(s.title) ? (
                      <div
                        key={i}
                        className="flex flex-col gap-2 rounded-card bg-sand px-[18px] py-4"
                      >
                        <h3 className="m-0 font-display text-base font-bold">
                          {s.title}
                        </h3>
                        <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5">
                          {listItems(s.body).map((item, j) => (
                            <li key={j}>{item}</li>
                          ))}
                        </ol>
                      </div>
                    ) : (
                      <div key={i} className="flex flex-col gap-1">
                        {s.title ? (
                          <h3 className="m-0 font-display text-base font-bold">
                            {s.title}
                          </h3>
                        ) : null}
                        <div className={markdownBody}>
                          <Markdown>{s.body || '—'}</Markdown>
                        </div>
                      </div>
                    ),
                  )}
                </div>
              ) : (
                <p className="m-0 text-[15px] leading-6 text-ink-3">
                  No notes yet.{' '}
                  {ai.text ? (
                    <>
                      Run{' '}
                      <strong className="text-ink-2">
                        Enrich (Deep Snoop)
                      </strong>{' '}
                      to gather a career timeline, projects, shared people and
                      conversation starters.
                    </>
                  ) : (
                    'Notes appear here after a Deep Snoop, which needs AI configured.'
                  )}
                </p>
              )}
            </section>

            <section
              aria-labelledby="prov-h"
              className="flex flex-col gap-3.5 rounded-card border border-line bg-surface p-5 sm:p-7"
            >
              <div className="flex flex-col gap-1">
                <Eyebrow className="text-[11px]">
                  Every fact shows its source
                </Eyebrow>
                <h2
                  id="prov-h"
                  className="m-0 font-display text-2xl leading-[29px] font-bold"
                >
                  Field provenance
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-sm">
                  <thead>
                    <tr>
                      {['Field', 'Confidence', 'Source', 'Fetched'].map(
                        (h, i) => (
                          <th
                            key={h}
                            scope="col"
                            className={cx(
                              'border-b border-line-strong py-2 text-left font-mono text-[11px] font-semibold tracking-[1px] text-ink-3 uppercase',
                              i === 0
                                ? 'pr-2.5'
                                : i === 3
                                  ? 'pl-2.5'
                                  : 'px-2.5',
                            )}
                          >
                            {h}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {TRACKED_FIELDS.map(({ key, label }) => {
                      const rawVal = (
                        person as unknown as Record<string, unknown>
                      )[key]
                      const hasVal =
                        rawVal !== undefined &&
                        rawVal !== null &&
                        rawVal !== '' &&
                        (!Array.isArray(rawVal) || rawVal.length > 0)
                      if (!hasVal) return null
                      const src = sourceByField.get(key)
                      const inferred = INFERRED_FIELDS.has(key)
                      return (
                        <tr key={key}>
                          <th
                            scope="row"
                            className="border-b border-line py-3 pr-2.5 text-left font-semibold"
                          >
                            {label}
                          </th>
                          <td className="border-b border-line px-2.5 py-3">
                            <ConfidenceBadge
                              confidence={
                                inferred ? 'low' : (src?.confidence ?? null)
                              }
                            />
                          </td>
                          <td className="border-b border-line px-2.5 py-3 font-mono text-xs break-all">
                            {src ? (
                              <a
                                href={src.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-sea"
                              >
                                {displayUrl(src.sourceUrl)}
                              </a>
                            ) : (
                              <span className="text-ink-3">
                                {inferred
                                  ? 'no source — inferred'
                                  : `no source — added by ${userName}`}
                              </span>
                            )}
                          </td>
                          <td className="border-b border-line py-3 pl-2.5 font-mono text-xs whitespace-nowrap text-ink-3">
                            {src?.fetchedAt ?? '—'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="m-0 text-[13px] text-ink-3">
                X handle is stored as a fact only and is never used as a source.
              </p>
            </section>
          </div>

          <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-5">
            <section
              aria-labelledby="talk-h"
              className="flex flex-col gap-3.5 rounded-card border border-line bg-surface p-6"
            >
              <h2
                id="talk-h"
                className="m-0 font-display text-xl leading-[25px] font-bold"
              >
                Events, talks &amp; hooks
              </h2>
              {combinedRolesAndTalks.length === 0 ? (
                <p className="m-0 text-sm text-ink-3">
                  No talks or event roles linked to this person.
                </p>
              ) : (
                combinedRolesAndTalks.map((t) => (
                  <div key={t.id} className="flex flex-col gap-3.5">
                    <div className="flex flex-col gap-1">
                      <span className="text-base leading-[22px] font-semibold">
                        &ldquo;{t.title}&rdquo;
                      </span>
                      {t.groupId && t.groupName ? (
                        <Link
                          to="/groups/$id"
                          params={{ id: t.groupId }}
                          className="text-[13px] font-medium"
                        >
                          {t.groupName}
                          {t.startsAt
                            ? ` · ${formatDate(t.startsAt, {
                                month: 'short',
                                day: 'numeric',
                              })}`
                            : ''}{' '}
                          →
                        </Link>
                      ) : null}
                    </div>
                    <HookCallout hook={t.hook} />
                  </div>
                ))
              )}
            </section>

            <section
              aria-labelledby="int-h"
              className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-col gap-0.5">
                <Eyebrow className="text-[11px]">
                  Have I talked with {firstName}?
                </Eyebrow>
                <h2
                  id="int-h"
                  className="m-0 font-display text-xl leading-[25px] font-bold"
                >
                  Interactions
                </h2>
              </div>

              <form
                onSubmit={handleLogInteraction}
                aria-label="Log an interaction"
                className="flex flex-col gap-3 rounded-card bg-paper p-3.5"
              >
                <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
                  <legend className="pb-1.5 text-xs font-semibold text-ink-2">
                    Kind
                  </legend>
                  {INTERACTION_KIND_OPTIONS.slice(0, 6).map((k) => (
                    <label
                      key={k}
                      className={cx(
                        'relative inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-[13px] font-medium sm:min-h-9',
                        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-sea-mid',
                        kind === k
                          ? 'border-ink bg-ink text-paper'
                          : 'border-line-strong bg-surface text-ink-2',
                      )}
                    >
                      <input
                        type="radio"
                        name="kind"
                        value={k}
                        checked={kind === k}
                        onChange={() => setKind(k)}
                        className="sr-only"
                      />
                      {k}
                    </label>
                  ))}
                </fieldset>
                <label className={fieldLabelClass}>
                  One-line summary
                  <input
                    type="text"
                    placeholder="What did you talk about?"
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    className={cx(fieldClass, 'font-normal')}
                  />
                </label>
                <label className={fieldLabelClass}>
                  <span>
                    Follow-up{' '}
                    <span className="font-normal text-ink-3">(optional)</span>
                  </span>
                  <input
                    type="text"
                    placeholder="e.g. send the demo link"
                    value={followUp}
                    onChange={(e) => setFollowUp(e.target.value)}
                    className={cx(fieldClass, 'font-normal')}
                  />
                </label>
                {groups.length > 0 && (
                  <label className={fieldLabelClass}>
                    <span>
                      Group or event{' '}
                      <span className="font-normal text-ink-3">(optional)</span>
                    </span>
                    <select
                      value={interactionGroup}
                      onChange={(e) => setInteractionGroup(e.target.value)}
                      className={cx(fieldClass, 'font-normal')}
                    >
                      <option value="">None</option>
                      {groups.map((g) => (
                        <option key={String(g.id)} value={String(g.id)}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <Button type="submit" variant="ink">
                  Log interaction
                </Button>
              </form>

              {personInteractions.length === 0 ? (
                <p className="m-0 text-sm text-ink-3">
                  No interactions logged yet.
                </p>
              ) : (
                <ol className="m-0 flex list-none flex-col p-0">
                  {personInteractions.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-col gap-1.5 border-t border-line py-3.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <KindPill kind={item.kind} />
                        <span className="font-mono text-xs text-ink-3">
                          {item.date}
                        </span>
                        {item.loggedBy ? (
                          <span className="font-mono text-[11px] text-ink-3">
                            · by {item.loggedBy}
                          </span>
                        ) : null}
                      </div>
                      <p className="m-0 text-sm leading-[21px]">
                        {item.summary}
                      </p>
                      {item.followUp ? (
                        <p className="m-0 text-[13px] leading-[19px] text-ink-2">
                          <strong className="font-semibold">Follow-up:</strong>{' '}
                          {item.followUp}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
      </PageMain>
    </AppShell>
  )
}
