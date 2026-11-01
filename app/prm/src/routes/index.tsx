/**
 * `/` — Pocket PRM Home dashboard.
 *
 * Mobile-first landing view designed for quick access at a conference, meetup,
 * or playground:
 * - Quick capture button & search shortcut
 * - Upcoming & active events (`group` where `kind === 'event'`)
 * - Groups overview chips
 * - Open follow-ups from recent interactions
 * - Upcoming birthdays (`person.birthday`)
 * - Recently contacted people
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useMemo, useState } from 'react'
import {
  eventsCollection,
  groupsCollection,
  interactionsCollection,
  organisationsCollection,
  peopleCollection,
} from '../db'
import { AppShell, PageHeader, PageMain } from '../components/app-shell'
import { CaptureSheet } from '../components/capture-sheet'
import { PersonCard } from '../components/person-card'
import {
  Avatar,
  Button,
  Card,
  CountChip,
  Eyebrow,
  GroupBadge,
  KindPill,
} from '../components/ui'
import { daysUntil, formatDate } from '../format'
import { usePrmInstance } from '../instance-context'

export const Route = createFileRoute('/')({
  component: HomeDashboardPage,
})

function HomeDashboardPage() {
  const instance = usePrmInstance()
  const [captureOpen, setCaptureOpen] = useState(false)

  const { data: people } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: groups } = useLiveQuery({
    query: (q) => q.from({ g: groupsCollection }),
  })
  const { data: legacyEvents } = useLiveQuery({
    query: (q) => q.from({ e: eventsCollection }),
  })
  const { data: interactions } = useLiveQuery({
    query: (q) => q.from({ i: interactionsCollection }),
  })
  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })

  const orgById = useMemo(() => {
    const m = new Map<string, string>()
    for (const o of orgs) m.set(String(o.id), o.name)
    return m
  }, [orgs])

  const groupById = useMemo(() => {
    const m = new Map<
      string,
      { id: string; name: string; color?: 'sea' | 'sun' | 'leaf' | 'clay' | 'plum' | 'ink' }
    >()
    for (const g of groups) {
      m.set(String(g.id), {
        id: String(g.id),
        name: g.name,
        color: g.color,
      })
    }
    return m
  }, [groups])

  const upcomingEvents = useMemo(() => {
    const byId = new Map<
      string,
      {
        id: string
        name: string
        startsAt?: string
        location?: string
        color?: 'sea' | 'sun' | 'leaf' | 'clay' | 'plum' | 'ink'
      }
    >()
    for (const g of groups) {
      if (g.kind === 'event') {
        byId.set(String(g.id), {
          id: String(g.id),
          name: g.name,
          startsAt: g.startsAt,
          location: g.location,
          color: g.color,
        })
      }
    }
    for (const e of legacyEvents) {
      const id = String(e.id)
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          name: e.name,
          startsAt: e.startsAt,
          location: e.location,
          color: 'sea',
        })
      }
    }
    return [...byId.values()].sort((a, b) =>
      (a.startsAt ?? '').localeCompare(b.startsAt ?? ''),
    )
  }, [groups, legacyEvents])

  const recurringGroups = useMemo(
    () => groups.filter((g) => (g.kind ?? 'group') === 'group'),
    [groups],
  )

  const followUps = useMemo(() => {
    const personById = new Map(people.map((p) => [String(p.id), p]))
    return interactions
      .filter((i) => Boolean(i.followUp?.trim()))
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 6)
      .map((i) => ({
        interaction: i,
        person: personById.get(String(i.person)),
      }))
  }, [interactions, people])

  const peopleWithBirthdays = useMemo(
    () => people.filter((p) => Boolean(p.birthday?.trim())).slice(0, 6),
    [people],
  )

  const recentPeople = useMemo(() => {
    const intCount = new Map<string, { count: number; lastDate?: string }>()
    for (const i of interactions) {
      const pid = String(i.person)
      const prev = intCount.get(pid) ?? { count: 0 }
      const lastDate =
        !prev.lastDate || i.date > prev.lastDate ? i.date : prev.lastDate
      intCount.set(pid, { count: prev.count + 1, lastDate })
    }
    return [...people]
      .sort((a, b) =>
        (b.lastContactAt ?? b.enrichedAt ?? '').localeCompare(
          a.lastContactAt ?? a.enrichedAt ?? '',
        ),
      )
      .slice(0, 6)
      .map((p) => {
        const pid = String(p.id)
        const stats = intCount.get(pid) ?? { count: 0 }
        return {
          person: p,
          interactionCount: stats.count,
          lastContact: stats.lastDate ?? p.lastContactAt,
        }
      })
  }, [people, interactions])

  return (
    <AppShell active="home">
      <PageMain>
        <PageHeader
          eyebrow="Personal Relationship Manager"
          title={`${instance.name || 'Who Does What'}.`}
          lede={instance.tagline}
          aside={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                onClick={() => setCaptureOpen(true)}
              >
                + Quick capture
              </Button>
              <Link
                to="/people"
                className="inline-flex min-h-11 items-center rounded-full border border-line-strong bg-surface px-4 text-sm font-semibold text-ink no-underline hover:bg-cream"
              >
                Search {people.length} people →
              </Link>
            </div>
          }
        />

        <CaptureSheet
          open={captureOpen}
          onClose={() => setCaptureOpen(false)}
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="flex flex-col gap-3.5 p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Eyebrow>Gatherings &amp; conferences</Eyebrow>
                <h2 className="m-0 mt-0.5 font-display text-xl font-bold">
                  Events
                </h2>
              </div>
              <Link
                to="/groups"
                className="text-xs font-semibold text-sea no-underline hover:underline"
              >
                All groups &amp; events →
              </Link>
            </div>
            {upcomingEvents.length === 0 ? (
              <p className="m-0 text-sm text-ink-3">
                No events scheduled yet.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {upcomingEvents.slice(0, 4).map((ev) => {
                  const days = daysUntil(ev.startsAt)
                  const daysLabel =
                    days === null
                      ? null
                      : days > 1
                        ? `In ${days}d`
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
                      className="flex items-center justify-between gap-3 rounded-field border border-line bg-paper px-3.5 py-2.5 text-ink no-underline hover:border-sea"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-display text-base font-bold">
                          {ev.name}
                        </div>
                        <div className="truncate text-xs text-ink-3">
                          {[
                            ev.startsAt ? formatDate(ev.startsAt) : null,
                            ev.location,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      {daysLabel && (
                        <span className="shrink-0 font-mono text-xs font-semibold text-sea">
                          {daysLabel}
                        </span>
                      )}
                    </Link>
                  )
                })}
              </div>
            )}

            {recurringGroups.length > 0 && (
              <div className="border-t border-line pt-3">
                <div className="mb-2 font-mono text-[11px] font-semibold tracking-[1px] text-ink-3 uppercase">
                  Circles &amp; groups
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recurringGroups.map((g) => (
                    <Link
                      key={String(g.id)}
                      to="/groups/$id"
                      params={{ id: String(g.id) }}
                      className="no-underline"
                    >
                      <GroupBadge
                        name={g.name}
                        color={g.color ?? 'sea'}
                      />
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card className="flex flex-col gap-3.5 p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Eyebrow>Remember to follow up</Eyebrow>
                <h2 className="m-0 mt-0.5 font-display text-xl font-bold">
                  Open follow-ups &amp; birthdays
                </h2>
              </div>
              <CountChip tone="sun">{followUps.length}</CountChip>
            </div>

            {followUps.length === 0 ? (
              <p className="m-0 text-sm text-ink-3">
                No follow-ups pending right now.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {followUps.map(({ interaction: item, person: p }) => (
                  <Link
                    key={String(item.id)}
                    to="/people/$id"
                    params={{ id: String(item.person) }}
                    className="flex items-start gap-3 rounded-field border border-line bg-paper p-3 text-ink no-underline hover:border-sea"
                  >
                    <Avatar
                      name={p?.name ?? String(item.person)}
                      photoUrl={p?.photo}
                      size={44}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm font-bold">
                          {p?.name ?? item.person}
                        </span>
                        <KindPill kind={item.kind} />
                        <span className="font-mono text-[11px] text-ink-3">
                          {item.date}
                        </span>
                      </div>
                      <p className="m-0 mt-1 text-xs font-medium text-ink">
                        Follow-up: {item.followUp}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}

            {peopleWithBirthdays.length > 0 && (
              <div className="border-t border-line pt-3">
                <div className="mb-2 font-mono text-[11px] font-semibold tracking-[1px] text-ink-3 uppercase">
                  Birthdays on file
                </div>
                <div className="flex flex-wrap gap-2">
                  {peopleWithBirthdays.map((p) => (
                    <Link
                      key={String(p.id)}
                      to="/people/$id"
                      params={{ id: String(p.id) }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-3 py-1 text-xs font-medium text-ink no-underline hover:border-sea"
                    >
                      <span>🎂 {p.name}</span>
                      <span className="font-mono text-ink-3">
                        {p.birthday}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>

        <section className="flex flex-col gap-3.5">
          <div className="flex items-center justify-between border-b-2 border-ink pb-2">
            <h2 className="m-0 font-display text-2xl font-bold">
              Recently active people
            </h2>
            <Link
              to="/people"
              className="text-sm font-semibold text-sea no-underline hover:underline"
            >
              Browse all {people.length} →
            </Link>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3.5">
            {recentPeople.map(({ person: p, interactionCount, lastContact }) => (
              <PersonCard
                key={String(p.id)}
                person={{
                  id: String(p.id),
                  name: p.name,
                  aliases: p.aliases ?? [],
                  pronouns: p.pronouns,
                  photoUrl: p.photo,
                  headline: p.headline,
                  organisation: p.org ? orgById.get(String(p.org)) : undefined,
                  location: p.location,
                  groups: (p.groups ?? [])
                    .map((gid) => groupById.get(gid))
                    .filter((g): g is NonNullable<typeof g> => Boolean(g)),
                  tags: p.tags ?? [],
                  interests: p.interests ?? [],
                  tier: p.tier,
                  enrichmentStatus: p.enrichmentStatus,
                  interactionCount,
                  lastContact,
                }}
              />
            ))}
          </div>
        </section>
      </PageMain>
    </AppShell>
  )
}
