/**
 * Shared Group / Event detail view used by both `/groups/$id` and `/events/$id`.
 *
 * - For `kind: 'group'` (e.g. "TanStack", "Creators"): shows group members, lets
 *   users add/remove people, and filters by search.
 * - For `kind: 'event'` (e.g. "Timmy's Birthday Party", "AI Coding Summit 2026"):
 *   shows date/time/location, talked-with progress bar, optional Markdown
 *   table importer, and people grouped by priority (`high` / `tier-1`,
 *   `medium` / `tier-2`, `low` / `tier-3`, `unranked`).
 */
import { Link } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useId, useMemo, useState } from 'react'
import { callOp } from '@tanstack/cms-api/start'
import {
  eventRolesCollection,
  eventsCollection,
  groupsCollection,
  interactionsCollection,
  organisationsCollection,
  peopleCollection,
  talksCollection,
} from '../db'
import {
  AppShell,
  PageHeader,
  PageMain,
  notifyReviewChanged,
} from './app-shell'
import { PersonCard, SpeakerRow } from './person-card'
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  GroupBadge,
  SkeletonList,
  TierBadge,
  cx,
  fieldClass,
  fieldLabelClass,
} from './ui'
import { daysUntil, formatDate } from '../format'
import { usePrmInstance } from '../instance-context'

const TIER_ORDER: Array<'tier-1' | 'tier-2' | 'tier-3' | 'unranked'> = [
  'tier-1',
  'tier-2',
  'tier-3',
  'unranked',
]

const TIER_TITLES: Record<string, string> = {
  'tier-1': 'High-priority targets & key people',
  'tier-2': 'Medium priority & collaborators',
  'tier-3': 'Worth catching up with',
  unranked: 'Attendees & unranked',
}

function priorityToTier(
  priority?: string,
  personTier?: string,
): 'tier-1' | 'tier-2' | 'tier-3' | 'unranked' {
  if (priority === 'high') return 'tier-1'
  if (priority === 'medium') return 'tier-2'
  if (priority === 'low') return 'tier-3'
  if (
    personTier === 'tier-1' ||
    personTier === 'tier-2' ||
    personTier === 'tier-3'
  ) {
    return personTier
  }
  return 'unranked'
}

export function GroupOrEventDetailView({ id }: { id: string }) {
  const importPanelId = useId()
  const instance = usePrmInstance()

  const {
    data: groups,
    collection: groupsQuery,
    isLoading: groupsLoading,
    isLoadingError: groupsLoadingError,
    isSyncError: groupsSyncError,
  } = useLiveQuery({
    query: (q) => q.from({ g: groupsCollection }),
  })
  const { data: legacyEvents, isLoading: eventsLoading } = useLiveQuery({
    query: (q) => q.from({ e: eventsCollection }),
  })
  const {
    data: people,
    collection: peopleQuery,
    isLoading: peopleLoading,
    isLoadingError: peopleLoadingError,
    isSyncError: peopleSyncError,
  } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })
  const { data: eventRoles } = useLiveQuery({
    query: (q) => q.from({ r: eventRolesCollection }),
  })
  const { data: talks } = useLiveQuery({
    query: (q) => q.from({ t: talksCollection }),
  })
  const { data: interactions } = useLiveQuery({
    query: (q) => q.from({ i: interactionsCollection }),
  })

  const groupOrEvent = useMemo(() => {
    const foundGroup = groups.find((g) => String(g.id) === id)
    if (foundGroup) {
      return {
        id: String(foundGroup.id),
        name: foundGroup.name,
        kind: (foundGroup.kind ?? 'group') as 'group' | 'event',
        description: foundGroup.description,
        color: foundGroup.color ?? 'sea',
        startsAt: foundGroup.startsAt,
        endsAt: foundGroup.endsAt,
        location: foundGroup.location,
        url: foundGroup.url,
      }
    }
    const foundEvent = legacyEvents.find((e) => String(e.id) === id)
    if (foundEvent) {
      return {
        id: String(foundEvent.id),
        name: foundEvent.name,
        kind: 'event' as const,
        description: undefined,
        color: 'sea' as const,
        startsAt: foundEvent.startsAt,
        endsAt: undefined,
        location: foundEvent.location,
        url: foundEvent.url,
      }
    }
    return null
  }, [groups, legacyEvents, id])

  const [selectedPersonToAdd, setSelectedPersonToAdd] = useState('')
  const [roleInput, setRoleInput] = useState('')
  const [titleInput, setTitleInput] = useState('')
  const [hookInput, setHookInput] = useState('')
  const [priorityInput, setPriorityInput] = useState<
    'high' | 'medium' | 'low' | 'unranked'
  >('high')
  const [addingMember, setAddingMember] = useState(false)

  const memberDetails = useMemo(() => {
    const rolesForGroup = eventRoles.filter((r) => String(r.group) === id)
    const roleByPerson = new Map<string, (typeof rolesForGroup)[number]>()
    for (const r of rolesForGroup) {
      roleByPerson.set(String(r.person), r)
    }

    const eventTalks = talks.filter((t) => String(t.event) === id)
    const talkBySpeaker = new Map<string, (typeof eventTalks)[number]>()
    for (const t of eventTalks) {
      talkBySpeaker.set(String(t.speaker), t)
    }

    const matchingPeople = people.filter((p) => {
      const pid = String(p.id)
      if (Array.isArray(p.groups) && p.groups.includes(id)) return true
      if (roleByPerson.has(pid)) return true
      if (talkBySpeaker.has(pid)) return true
      if (
        id === 'ai-coding-summit-2026' &&
        Array.isArray(p.tags) &&
        p.tags.includes('summit-2026')
      ) {
        return true
      }
      return false
    })

    return matchingPeople.map((p) => {
      const pid = String(p.id)
      const er = roleByPerson.get(pid)
      const tk = talkBySpeaker.get(pid)
      const org = orgs.find((o) => String(o.id) === String(p.org ?? ''))
      const personInts = interactions
        .filter((i) => String(i.person) === pid)
        .sort((a, b) => (a.date < b.date ? 1 : -1))
      const tier = priorityToTier(er?.priority, p.tier)
      return {
        person: p,
        tier,
        roleLabel: er?.role,
        talkTitle: er?.title ?? tk?.title,
        hook: er?.hook ?? tk?.hook,
        orgName: org?.name,
        talkedCount: personInts.length,
        lastTalked: personInts[0]?.date,
      }
    })
  }, [eventRoles, talks, people, orgs, interactions, id])

  const speakersByTier = useMemo(() => {
    const grouped: Record<string, typeof memberDetails> = {
      'tier-1': [],
      'tier-2': [],
      'tier-3': [],
      unranked: [],
    }
    for (const item of memberDetails) {
      grouped[item.tier]!.push(item)
    }
    return grouped
  }, [memberDetails])

  const nonMembers = useMemo(() => {
    const memberIds = new Set(memberDetails.map((m) => String(m.person.id)))
    return people
      .filter((p) => !memberIds.has(String(p.id)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [people, memberDetails])

  const [showImporter, setShowImporter] = useState(false)
  const [markdownInput, setMarkdownInput] = useState(
    `| Name | Role / Org | Talk | Tier | Hook | Source URL |\n|---|---|---|---|---|---|\n| Ada Lovelace | Chief Architect at Analytical Engine | Compiling Symbolic Loops | Tier 1 | Compare loop unrolling notes | https://analytical.example.org/ada |`,
  )
  const [importStatus, setImportStatus] = useState<{
    tone: 'busy' | 'ok' | 'error'
    text: string
  } | null>(null)

  async function handleImport(e: React.FormEvent) {
    e.preventDefault()
    setImportStatus({
      tone: 'busy',
      text: instance.approvalRequired
        ? 'Staging speaker map in Review…'
        : 'Importing rows…',
    })
    try {
      const res = (await callOp({
        data: {
          name: 'import_people',
          input: { markdown: markdownInput, eventId: id },
        },
      })) as { importedCount?: number }
      const n = res.importedCount ?? 0
      setImportStatus({
        tone: 'ok',
        text: instance.approvalRequired
          ? `${n} ${n === 1 ? 'row' : 'rows'} staged in Review under actor "import".`
          : `${n} ${n === 1 ? 'row' : 'rows'} imported into ${groupOrEvent?.name ?? id}.`,
      })
      notifyReviewChanged()
      void peopleCollection.utils.refetch()
      void eventRolesCollection.utils.refetch()
    } catch (err) {
      setImportStatus({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Speaker-map import failed.',
      })
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedPersonToAdd) return
    const targetPerson = people.find(
      (p) => String(p.id) === selectedPersonToAdd,
    )
    if (!targetPerson) return
    setAddingMember(true)
    try {
      const currentGroups = Array.isArray(targetPerson.groups)
        ? targetPerson.groups
        : []
      if (!currentGroups.includes(id)) {
        await peopleCollection.update(String(targetPerson.id), (draft) => {
          draft.groups = [...currentGroups, id]
        })
      }
      if (
        groupOrEvent?.kind === 'event' &&
        (roleInput.trim() || titleInput.trim() || hookInput.trim())
      ) {
        const roleId = `role-${id}-${String(targetPerson.id)}`
        await eventRolesCollection.insert({
          id: roleId,
          person: String(targetPerson.id),
          group: id,
          ...(roleInput.trim() ? { role: roleInput.trim() } : {}),
          ...(titleInput.trim() ? { title: titleInput.trim() } : {}),
          ...(hookInput.trim() ? { hook: hookInput.trim() } : {}),
          priority: priorityInput,
          published: true,
        })
      }
      setSelectedPersonToAdd('')
      setRoleInput('')
      setTitleInput('')
      setHookInput('')
    } finally {
      setAddingMember(false)
    }
  }

  if (
    groupsLoadingError ||
    groupsSyncError ||
    peopleLoadingError ||
    peopleSyncError
  ) {
    return (
      <AppShell active="groups">
        <PageMain>
          <ErrorState
            title="Couldn't load the group or event."
            message="The CMS didn't respond."
            onRetry={() => {
              void (
                groupsLoadingError
                  ? groupsQuery.reload()
                  : groupsCollection.utils.refetch()
              ).catch(() => {})
              void eventsCollection.utils.refetch()
              void (
                peopleLoadingError
                  ? peopleQuery.reload()
                  : peopleCollection.utils.refetch()
              ).catch(() => {})
            }}
          />
        </PageMain>
      </AppShell>
    )
  }

  if ((groupsLoading || eventsLoading || peopleLoading) && !groupOrEvent) {
    return (
      <AppShell active="groups">
        <PageMain>
          <SkeletonList
            count={4}
            label="Loading group…"
            className="flex flex-col gap-3"
          />
        </PageMain>
      </AppShell>
    )
  }

  if (!groupOrEvent) {
    return (
      <AppShell active="groups">
        <PageMain>
          <EmptyState title={`Not in the PRM: ${id}`}>
            No group or event with this id exists yet.{' '}
            <Link to="/groups">All groups &amp; events →</Link>
          </EmptyState>
        </PageMain>
      </AppShell>
    )
  }

  const isEvent = groupOrEvent.kind === 'event'
  const total = memberDetails.length
  const talkedTotal = memberDetails.filter((r) => r.talkedCount > 0).length
  const days = daysUntil(groupOrEvent.startsAt)
  const daysLabel =
    days === null
      ? null
      : days > 1
        ? `${days} days out`
        : days === 1
          ? 'Tomorrow'
          : days === 0
            ? 'Today'
            : `${-days} days ago`

  return (
    <AppShell active="groups">
      <PageMain>
        <div className="flex items-center justify-between gap-3">
          <Link
            to="/groups"
            className="inline-flex min-h-9 items-center text-sm font-medium text-ink-2 no-underline hover:text-ink"
          >
            ← All groups &amp; events
          </Link>
          <GroupBadge
            name={isEvent ? 'Event' : 'Group'}
            color={groupOrEvent.color}
          />
        </div>

        <PageHeader
          eyebrow={isEvent ? 'Event target map & roster' : 'Group roster'}
          title={groupOrEvent.name}
          lede={
            <>
              {[
                groupOrEvent.startsAt
                  ? formatDate(groupOrEvent.startsAt)
                  : null,
                groupOrEvent.endsAt
                  ? `to ${formatDate(groupOrEvent.endsAt)}`
                  : null,
                groupOrEvent.location,
                groupOrEvent.description,
              ]
                .filter(Boolean)
                .join(' · ')}
              {groupOrEvent.url ? (
                <>
                  {' · '}
                  <a
                    href={groupOrEvent.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium"
                  >
                    Event site ↗
                  </a>
                </>
              ) : null}
            </>
          }
          aside={
            <div className="flex min-w-[240px] flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-display text-xl font-bold">
                  {talkedTotal} of {total} talked
                </span>
                {daysLabel ? (
                  <span className="font-mono text-xs text-ink-3">
                    {daysLabel}
                  </span>
                ) : null}
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={talkedTotal}
                aria-label="People talked with"
                className="h-2.5 overflow-hidden rounded-full bg-cream"
              >
                <div
                  className="h-full rounded-full bg-leaf"
                  style={{
                    width: `${total ? Math.round((talkedTotal / total) * 100) : 0}%`,
                  }}
                />
              </div>
            </div>
          }
        />

        {nonMembers.length > 0 && (
          <Card className="p-4 sm:p-5">
            <form
              onSubmit={handleAddMember}
              className="flex flex-col gap-3"
              aria-label="Add person to group or event"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className={fieldLabelClass}>
                    Add someone to {groupOrEvent.name}
                  </span>
                  <select
                    value={selectedPersonToAdd}
                    onChange={(e) => setSelectedPersonToAdd(e.target.value)}
                    className={fieldClass}
                  >
                    <option value="">Choose a person…</option>
                    {nonMembers.map((p) => (
                      <option key={String(p.id)} value={String(p.id)}>
                        {p.name} — {p.headline}
                      </option>
                    ))}
                  </select>
                </label>
                {isEvent ? (
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Priority</span>
                    <select
                      value={priorityInput}
                      onChange={(e) =>
                        setPriorityInput(
                          e.target.value as
                            | 'high'
                            | 'medium'
                            | 'low'
                            | 'unranked',
                        )
                      }
                      className={fieldClass}
                    >
                      <option value="high">High (Tier 1)</option>
                      <option value="medium">Medium (Tier 2)</option>
                      <option value="low">Low (Tier 3)</option>
                      <option value="unranked">Unranked</option>
                    </select>
                  </label>
                ) : (
                  <div className="flex items-end">
                    <Button
                      type="submit"
                      variant="secondary"
                      disabled={!selectedPersonToAdd || addingMember}
                    >
                      {addingMember ? 'Adding…' : '+ Add to group'}
                    </Button>
                  </div>
                )}
              </div>

              {isEvent && selectedPersonToAdd && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Role (optional)</span>
                    <input
                      type="text"
                      value={roleInput}
                      onChange={(e) => setRoleInput(e.target.value)}
                      placeholder="speaker, host, guest…"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>
                      Talk or note title (optional)
                    </span>
                    <input
                      type="text"
                      value={titleInput}
                      onChange={(e) => setTitleInput(e.target.value)}
                      placeholder="Session or topic"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>
                      Hook / conversation starter
                    </span>
                    <input
                      type="text"
                      value={hookInput}
                      onChange={(e) => setHookInput(e.target.value)}
                      placeholder="What to ask them about"
                      className={fieldClass}
                    />
                  </label>
                </div>
              )}

              {isEvent && (
                <div>
                  <Button
                    type="submit"
                    variant="secondary"
                    disabled={!selectedPersonToAdd || addingMember}
                  >
                    {addingMember ? 'Adding…' : '+ Add to event'}
                  </Button>
                </div>
              )}
            </form>
          </Card>
        )}

        {isEvent && (
          <section
            aria-label="Import speaker map"
            className="flex flex-col rounded-card border border-line bg-surface py-2 pr-2 pl-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="py-2 text-sm text-ink-2">
                {instance.approvalRequired
                  ? 'Paste a speaker or guest table. Rows are staged in Review.'
                  : 'Paste a Markdown table of speakers or guests to import into this event.'}
              </span>
              <Button
                variant="secondary"
                aria-expanded={showImporter}
                aria-controls={importPanelId}
                onClick={() => setShowImporter((v) => !v)}
                className="shadow-none"
              >
                {showImporter ? 'Hide import' : 'Import speaker-map Markdown'}
              </Button>
            </div>
            {showImporter ? (
              <form
                id={importPanelId}
                onSubmit={(e) => void handleImport(e)}
                className="flex flex-col gap-3 pt-4 pr-3 pb-3"
              >
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink-2">
                  Speaker-map Markdown
                  <textarea
                    rows={6}
                    value={markdownInput}
                    onChange={(e) => setMarkdownInput(e.target.value)}
                    className="w-full resize-y rounded-field border border-field bg-paper px-3.5 py-3 font-mono text-[13px] leading-5 font-normal text-ink"
                  />
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="submit"
                    disabled={importStatus?.tone === 'busy'}
                  >
                    {instance.approvalRequired
                      ? 'Stage import to /review'
                      : 'Import rows'}
                  </Button>
                  {importStatus ? (
                    <span
                      role="status"
                      className={cx(
                        'rounded-full px-3 py-1.5 text-[13px]',
                        importStatus.tone === 'ok' &&
                          'bg-leaf-tint text-leaf-ink',
                        importStatus.tone === 'busy' && 'bg-sea-tint text-sea',
                        importStatus.tone === 'error' &&
                          'bg-clay-tint text-clay-ink',
                      )}
                    >
                      {importStatus.text}
                    </span>
                  ) : null}
                  {importStatus?.tone === 'ok' && instance.approvalRequired ? (
                    <Link
                      to="/review"
                      className="inline-flex min-h-11 items-center text-sm font-semibold"
                    >
                      Review →
                    </Link>
                  ) : null}
                </div>
              </form>
            ) : null}
          </section>
        )}

        {isEvent ? (
          TIER_ORDER.map((tier) => {
            const rows = speakersByTier[tier] ?? []
            const headingId = `tier-${tier}`
            return (
              <section
                key={tier}
                aria-labelledby={headingId}
                className="flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-2 border-b-2 border-ink pb-2.5">
                  <TierBadge tier={tier} />
                  <h2
                    id={headingId}
                    className="m-0 flex-auto font-display text-[22px] leading-7 font-bold sm:text-[26px] sm:leading-8"
                  >
                    {TIER_TITLES[tier]}
                  </h2>
                  <span className="font-mono text-sm text-ink-3">
                    {rows.length}
                  </span>
                </div>
                {rows.length === 0 ? (
                  <p className="m-0 py-[18px] text-sm text-ink-3">
                    Nobody in this tier yet.
                  </p>
                ) : (
                  rows.map(
                    ({
                      person,
                      talkTitle,
                      hook,
                      orgName,
                      talkedCount,
                      lastTalked,
                    }) => (
                      <SpeakerRow
                        key={String(person.id)}
                        person={{
                          id: String(person.id),
                          name: person.name,
                          aliases: person.aliases ?? [],
                          pronouns: person.pronouns,
                          photoUrl: person.photo,
                          headline: person.headline,
                          organisation: orgName,
                          location: person.location,
                          tags: person.tags ?? [],
                          interests: person.interests ?? [],
                          tier: person.tier,
                          enrichmentStatus: person.enrichmentStatus,
                          interactionCount: talkedCount,
                          lastContact: lastTalked,
                        }}
                        talkTitle={talkTitle}
                        hook={hook}
                      />
                    ),
                  )
                )}
              </section>
            )
          })
        ) : memberDetails.length === 0 ? (
          <EmptyState title={`Nobody in ${groupOrEvent.name} yet.`}>
            Use the picker above or edit a person card to add them to this
            group.
          </EmptyState>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3.5">
            {memberDetails.map(
              ({ person, orgName, talkedCount, lastTalked }) => (
                <PersonCard
                  key={String(person.id)}
                  person={{
                    id: String(person.id),
                    name: person.name,
                    aliases: person.aliases ?? [],
                    pronouns: person.pronouns,
                    photoUrl: person.photo,
                    headline: person.headline,
                    organisation: orgName,
                    location: person.location,
                    tags: person.tags ?? [],
                    interests: person.interests ?? [],
                    tier: person.tier,
                    enrichmentStatus: person.enrichmentStatus,
                    interactionCount: talkedCount,
                    lastContact: lastTalked,
                  }}
                />
              ),
            )}
          </div>
        )}
      </PageMain>
    </AppShell>
  )
}
