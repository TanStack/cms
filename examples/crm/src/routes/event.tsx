/**
 * `/events/$id` — the conference / event briefing view (§6).
 *
 * Groups all speakers at the event by priority tier (`tier-1`, `tier-2`,
 * `tier-3`, `unranked`). Each row displays:
 * - Photo
 * - **What they do** (`headline`) + Name + Org
 * - Talk title + **Jack's hook** (`talk.hook`)
 * - Talked-with-them-yet checkmark derived from `interaction` rows
 *
 * Also provides an **Import speaker-map Markdown** panel (`import_people` op)
 * that stages speaker rows into `/review` ("Even our seed data went through
 * governance", §7).
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useId, useMemo, useState } from 'react'
import { callOp } from '@tanstack/cms-api/start'
import {
  eventsCollection,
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
} from '../components/app-shell'
import { SpeakerRow } from '../components/person-card'
import {
  Button,
  EmptyState,
  ErrorState,
  SkeletonList,
  TierBadge,
  cx,
} from '../components/ui'
import { daysUntil, formatDate } from '../format'

export const Route = createFileRoute('/events/$id')({
  component: EventPage,
})

const TIER_ORDER: Array<'tier-1' | 'tier-2' | 'tier-3' | 'unranked'> = [
  'tier-1',
  'tier-2',
  'tier-3',
  'unranked',
]

const TIER_TITLES: Record<string, string> = {
  'tier-1': 'High-priority targets & co-panelists',
  'tier-2': 'Adjacent tracks & platform builders',
  'tier-3': 'Worth catching in the hallway',
  unranked: 'Unranked / needs disambiguation',
}

function EventPage() {
  const { id } = Route.useParams()
  const importPanelId = useId()

  const {
    data: events,
    isLoading: eventsLoading,
    isError: eventsError,
  } = useLiveQuery({
    query: (q) => q.from({ e: eventsCollection }),
  })
  const {
    data: people,
    isLoading: peopleLoading,
    isError: peopleError,
  } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })
  const { data: talks } = useLiveQuery({
    query: (q) => q.from({ t: talksCollection }),
  })
  const { data: interactions } = useLiveQuery({
    query: (q) => q.from({ i: interactionsCollection }),
  })

  const event = useMemo(
    () => events.find((e) => String(e.id) === id),
    [events, id],
  )

  const speakersByTier = useMemo(() => {
    const eventTalks = talks.filter((t) => String(t.event) === id)
    const talkBySpeaker = new Map<string, (typeof eventTalks)[number]>()
    for (const t of eventTalks) {
      talkBySpeaker.set(String(t.speaker), t)
    }

    const eventPeople = people.filter(
      (p) =>
        talkBySpeaker.has(String(p.id)) ||
        (Array.isArray(p.tags) && p.tags.includes('summit-2026')),
    )

    const grouped: Record<
      string,
      Array<{
        person: (typeof people)[number]
        talk?: (typeof eventTalks)[number]
        orgName?: string
        talkedCount: number
        lastTalked?: string
      }>
    > = {
      'tier-1': [],
      'tier-2': [],
      'tier-3': [],
      unranked: [],
    }

    for (const p of eventPeople) {
      const pid = String(p.id)
      const tier = p.tier && grouped[p.tier] ? p.tier : 'unranked'
      const org = orgs.find((o) => String(o.id) === String(p.org ?? ''))
      const personInts = interactions
        .filter((i) => String(i.person) === pid)
        .sort((a, b) => (a.date < b.date ? 1 : -1))
      grouped[tier]!.push({
        person: p,
        talk: talkBySpeaker.get(pid),
        orgName: org?.name,
        talkedCount: personInts.length,
        lastTalked: personInts[0]?.date,
      })
    }
    return grouped
  }, [talks, people, orgs, interactions, id])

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
    setImportStatus({ tone: 'busy', text: 'Staging speaker map in Review…' })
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
        text: `${n} ${n === 1 ? 'row' : 'rows'} staged in Review under actor "import".`,
      })
      notifyReviewChanged()
    } catch (err) {
      setImportStatus({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Speaker-map import failed.',
      })
    }
  }

  if (eventsError || peopleError) {
    return (
      <AppShell active="summit">
        <PageMain>
          <ErrorState
            title="Couldn't load the event."
            message="The CMS didn't respond."
            onRetry={() => {
              void eventsCollection.utils.refetch()
              void peopleCollection.utils.refetch()
            }}
          />
        </PageMain>
      </AppShell>
    )
  }

  if (eventsLoading || peopleLoading) {
    return (
      <AppShell active="summit">
        <PageMain>
          <SkeletonList
            count={4}
            label="Loading event…"
            className="flex flex-col gap-3"
          />
        </PageMain>
      </AppShell>
    )
  }

  if (!event) {
    return (
      <AppShell active="summit">
        <PageMain>
          <EmptyState title={`Not in the CRM: ${id}`}>
            No event with this id exists yet.{' '}
            <Link to="/people">All people →</Link>
          </EmptyState>
        </PageMain>
      </AppShell>
    )
  }

  const allRows = TIER_ORDER.flatMap((t) => speakersByTier[t] ?? [])
  const total = allRows.length
  const talkedTotal = allRows.filter((r) => r.talkedCount > 0).length
  const days = daysUntil(event.startsAt)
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
    <AppShell active="summit">
      <PageMain>
        <PageHeader
          eyebrow="Conference target map"
          title={event.name}
          lede={
            <>
              {[formatDate(event.startsAt), event.location]
                .filter(Boolean)
                .join(' · ')}
              {event.url ? (
                <>
                  {' · '}
                  <a
                    href={event.url}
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
            <div className="flex min-w-[260px] flex-col gap-2">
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
                aria-label="Targets talked with"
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

        <section
          aria-label="Import speaker map"
          className="flex flex-col rounded-card border border-line bg-surface py-2 pr-2 pl-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="py-2 text-sm text-ink-2">
              Paste a speaker table. Rows are staged in Review, never written
              directly.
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
                  Stage import to /review
                </Button>
                {importStatus ? (
                  <span
                    role="status"
                    className={cx(
                      'rounded-full px-3 py-1.5 text-[13px]',
                      importStatus.tone === 'ok' && 'bg-leaf-tint text-leaf-ink',
                      importStatus.tone === 'busy' && 'bg-sea-tint text-sea',
                      importStatus.tone === 'error' &&
                        'bg-clay-tint text-clay-ink',
                    )}
                  >
                    {importStatus.text}
                  </span>
                ) : null}
                {importStatus?.tone === 'ok' ? (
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

        {TIER_ORDER.map((tier) => {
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
                rows.map(({ person, talk, orgName, talkedCount, lastTalked }) => (
                  <SpeakerRow
                    key={String(person.id)}
                    person={{
                      id: String(person.id),
                      name: person.name,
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
                    talkTitle={talk?.title}
                    hook={talk?.hook}
                  />
                ))
              )}
            </section>
          )
        })}
      </PageMain>
    </AppShell>
  )
}
