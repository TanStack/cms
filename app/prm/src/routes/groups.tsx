/**
 * `/groups` — Groups & Events hub.
 *
 * Shows recurring groups (e.g. "TanStack", "Creators", "Oak St & School Parents")
 * and time-bounded events (`kind: 'event'`, e.g. "Timmy's Birthday Party",
 * "AI Coding Summit 2026"), with quick inline creation for both.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useMemo, useState } from 'react'
import { slugify } from '@tanstack/cms-core'
import {
  eventRolesCollection,
  eventsCollection,
  groupsCollection,
  peopleCollection,
  talksCollection,
} from '../db'
import { AppShell, PageHeader, PageMain } from '../components/app-shell'
import {
  Button,
  Card,
  CountChip,
  EmptyState,
  ErrorState,
  Eyebrow,
  GroupBadge,
  SkeletonList,
  fieldClass,
  fieldLabelClass,
} from '../components/ui'
import { daysUntil, formatDate } from '../format'

export const Route = createFileRoute('/groups')({
  component: GroupsPage,
})

function GroupsPage() {
  const {
    data: groups,
    collection: groupsQuery,
    isLoading: groupsLoading,
    isLoadingError: groupsLoadingError,
    isSyncError: groupsSyncError,
  } = useLiveQuery({
    query: (q) => q.from({ g: groupsCollection }),
  })
  const { data: legacyEvents } = useLiveQuery({
    query: (q) => q.from({ e: eventsCollection }),
  })
  const { data: people, isLoading: peopleLoading } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: eventRoles } = useLiveQuery({
    query: (q) => q.from({ r: eventRolesCollection }),
  })
  const { data: talks } = useLiveQuery({
    query: (q) => q.from({ t: talksCollection }),
  })

  const [createMode, setCreateMode] = useState<'group' | 'event' | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState<
    'sea' | 'sun' | 'leaf' | 'clay' | 'plum' | 'ink'
  >('sea')
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [location, setLocation] = useState('')
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)

  const allGroupsAndEvents = useMemo(() => {
    const byId = new Map<
      string,
      {
        id: string
        name: string
        kind: 'group' | 'event'
        description?: string
        color?: 'sea' | 'sun' | 'leaf' | 'clay' | 'plum' | 'ink'
        startsAt?: string
        endsAt?: string
        location?: string
        url?: string
      }
    >()
    for (const g of groups) {
      const id = String(g.id)
      byId.set(id, {
        id,
        name: g.name,
        kind: g.kind === 'event' ? 'event' : 'group',
        description: g.description,
        color: g.color,
        startsAt: g.startsAt,
        endsAt: g.endsAt,
        location: g.location,
        url: g.url,
      })
    }
    for (const e of legacyEvents) {
      const id = String(e.id)
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          name: e.name,
          kind: 'event',
          color: 'sea',
          startsAt: e.startsAt,
          location: e.location,
          url: e.url,
        })
      }
    }
    return [...byId.values()]
  }, [groups, legacyEvents])

  const memberCountByGroup = useMemo(() => {
    const counts = new Map<string, Set<string>>()
    const ensure = (gid: string) => {
      let s = counts.get(gid)
      if (!s) {
        s = new Set()
        counts.set(gid, s)
      }
      return s
    }
    for (const p of people) {
      const pid = String(p.id)
      for (const gid of p.groups ?? []) {
        ensure(gid).add(pid)
      }
      if (Array.isArray(p.tags) && p.tags.includes('summit-2026')) {
        ensure('ai-coding-summit-2026').add(pid)
      }
    }
    for (const r of eventRoles) {
      ensure(String(r.group)).add(String(r.person))
    }
    for (const t of talks) {
      ensure(String(t.event)).add(String(t.speaker))
    }
    return counts
  }, [people, eventRoles, talks])

  const recurringGroups = useMemo(
    () =>
      allGroupsAndEvents
        .filter((g) => g.kind === 'group')
        .sort((a, b) => a.name.localeCompare(b.name)),
    [allGroupsAndEvents],
  )

  const eventItems = useMemo(
    () =>
      allGroupsAndEvents
        .filter((g) => g.kind === 'event')
        .sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '')),
    [allGroupsAndEvents],
  )

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!createMode || !name.trim()) return
    setSaving(true)
    try {
      const id = slugify(name.trim()) || `group-${Date.now()}`
      await groupsCollection.insert({
        id,
        name: name.trim(),
        kind: createMode,
        ...(description.trim() ? { description: description.trim() } : {}),
        color,
        ...(createMode === 'event' && startsAt ? { startsAt } : {}),
        ...(createMode === 'event' && endsAt ? { endsAt } : {}),
        ...(createMode === 'event' && location.trim()
          ? { location: location.trim() }
          : {}),
        ...(createMode === 'event' && url.trim() ? { url: url.trim() } : {}),
        published: true,
      })
      setName('')
      setDescription('')
      setStartsAt('')
      setEndsAt('')
      setLocation('')
      setUrl('')
      setCreateMode(null)
    } finally {
      setSaving(false)
    }
  }

  if (groupsLoadingError || groupsSyncError) {
    return (
      <AppShell active="groups">
        <PageMain>
          <ErrorState
            title="Couldn't load groups & events."
            message="The PRM server didn't respond."
            onRetry={() => {
              void (
                groupsLoadingError
                  ? groupsQuery.reload()
                  : groupsCollection.utils.refetch()
              ).catch(() => {})
            }}
          />
        </PageMain>
      </AppShell>
    )
  }

  return (
    <AppShell active="groups">
      <PageMain>
        <PageHeader
          eyebrow="Circles, communities & gatherings"
          title="Groups & events."
          lede="Organize people into recurring circles (friends, family, TanStack, Founders) or time-bounded events (parties, meetups, conferences). Anyone can belong to more than one."
          aside={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={createMode === 'group' ? 'ink' : 'secondary'}
                onClick={() =>
                  setCreateMode((m) => (m === 'group' ? null : 'group'))
                }
              >
                + New group
              </Button>
              <Button
                type="button"
                variant={createMode === 'event' ? 'ink' : 'primary'}
                onClick={() =>
                  setCreateMode((m) => (m === 'event' ? null : 'event'))
                }
              >
                + New event
              </Button>
            </div>
          }
        />

        {createMode && (
          <Card className="p-5 sm:p-6">
            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <Eyebrow>
                  {createMode === 'event' ? 'Create event' : 'Create group'}
                </Eyebrow>
                <button
                  type="button"
                  onClick={() => setCreateMode(null)}
                  className="cursor-pointer text-xs font-semibold text-ink-3 hover:text-ink"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className={fieldLabelClass}>Name</span>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      createMode === 'event'
                        ? "Timmy's Birthday Party"
                        : 'Creators'
                    }
                    className={fieldClass}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={fieldLabelClass}>Badge color</span>
                  <select
                    value={color}
                    onChange={(e) =>
                      setColor(
                        e.target.value as
                          | 'sea'
                          | 'sun'
                          | 'leaf'
                          | 'clay'
                          | 'plum'
                          | 'ink',
                      )
                    }
                    className={fieldClass}
                  >
                    <option value="sea">Sea blue</option>
                    <option value="sun">Sun amber</option>
                    <option value="leaf">Leaf green</option>
                    <option value="plum">Plum purple</option>
                    <option value="clay">Clay coral</option>
                    <option value="ink">Ink neutral</option>
                  </select>
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className={fieldLabelClass}>Description (optional)</span>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Who is in this group or what this event is about"
                  className={fieldClass}
                />
              </label>

              {createMode === 'event' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Starts</span>
                    <input
                      type="datetime-local"
                      value={startsAt}
                      onChange={(e) => setStartsAt(e.target.value)}
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Ends</span>
                    <input
                      type="datetime-local"
                      value={endsAt}
                      onChange={(e) => setEndsAt(e.target.value)}
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Location</span>
                    <input
                      type="text"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Backyard / New York, NY"
                      className={fieldClass}
                    />
                  </label>
                </div>
              )}

              <div>
                <Button type="submit" variant="primary" disabled={saving}>
                  {saving
                    ? 'Saving…'
                    : createMode === 'event'
                      ? 'Create event'
                      : 'Create group'}
                </Button>
              </div>
            </form>
          </Card>
        )}

        {groupsLoading && peopleLoading ? (
          <SkeletonList count={4} label="Loading groups and events…" />
        ) : (
          <>
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between border-b-2 border-ink pb-2">
                <h2 className="m-0 font-display text-2xl font-bold">Events</h2>
                <CountChip tone="sun">{eventItems.length}</CountChip>
              </div>
              {eventItems.length === 0 ? (
                <EmptyState title="No events yet.">
                  Create an event for a birthday party, meetup, or conference to
                  track who is attending and who you have talked with.
                </EmptyState>
              ) : (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {eventItems.map((ev) => {
                    const count = memberCountByGroup.get(ev.id)?.size ?? 0
                    const days = daysUntil(ev.startsAt)
                    const daysLabel =
                      days === null
                        ? null
                        : days > 1
                          ? `In ${days} days`
                          : days === 1
                            ? 'Tomorrow'
                            : days === 0
                              ? 'Today'
                              : `${-days}d ago`
                    return (
                      <Link
                        key={ev.id}
                        to="/groups/$id"
                        params={{ id: ev.id }}
                        className="group block rounded-card border border-line bg-surface p-5 text-ink no-underline shadow-card transition-all hover:-translate-y-px hover:border-ink/40 hover:text-ink hover:shadow-soft"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <GroupBadge name="Event" color={ev.color ?? 'sea'} />
                          {daysLabel && (
                            <span className="font-mono text-xs font-semibold text-ink-3">
                              {daysLabel}
                            </span>
                          )}
                        </div>
                        <h3 className="m-0 mt-2.5 font-display text-xl font-bold group-hover:text-sea">
                          {ev.name}
                        </h3>
                        {ev.description && (
                          <p className="m-0 mt-1 text-sm text-ink-2">
                            {ev.description}
                          </p>
                        )}
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-xs text-ink-3">
                          <span>
                            {[
                              ev.startsAt ? formatDate(ev.startsAt) : null,
                              ev.location,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Date TBA'}
                          </span>
                          <span className="font-mono font-semibold text-ink-2">
                            {count} {count === 1 ? 'person' : 'people'} →
                          </span>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between border-b-2 border-ink pb-2">
                <h2 className="m-0 font-display text-2xl font-bold">Groups</h2>
                <CountChip tone="sun">{recurringGroups.length}</CountChip>
              </div>
              {recurringGroups.length === 0 ? (
                <EmptyState title="No groups yet.">
                  Create groups like TanStack, Creators, Founders, or Neighbors.
                </EmptyState>
              ) : (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {recurringGroups.map((g) => {
                    const count = memberCountByGroup.get(g.id)?.size ?? 0
                    return (
                      <Link
                        key={g.id}
                        to="/groups/$id"
                        params={{ id: g.id }}
                        className="group flex flex-col justify-between rounded-card border border-line bg-surface p-5 text-ink no-underline shadow-card transition-all hover:-translate-y-px hover:border-ink/40 hover:text-ink hover:shadow-soft"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <GroupBadge
                              name={g.name}
                              color={g.color ?? 'sea'}
                            />
                            <span className="font-mono text-xs font-semibold text-ink-3">
                              {count} {count === 1 ? 'member' : 'members'}
                            </span>
                          </div>
                          <h3 className="m-0 mt-3 font-display text-lg font-bold group-hover:text-sea">
                            {g.name}
                          </h3>
                          {g.description && (
                            <p className="m-0 mt-1 text-sm text-ink-2">
                              {g.description}
                            </p>
                          )}
                        </div>
                        <div className="mt-4 text-xs font-semibold text-sea">
                          View members →
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </PageMain>
    </AppShell>
  )
}
