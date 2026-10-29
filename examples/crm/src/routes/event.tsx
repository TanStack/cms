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
import { useMemo, useState } from 'react'
import { callOp } from '@tanstack/cms-api/start'
import {
  eventsCollection,
  interactionsCollection,
  organisationsCollection,
  peopleCollection,
  talksCollection,
} from '../db'
import { CrmShell, TierBadge } from '../components/crm-shell'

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
  'tier-1': 'Tier 1 — High-priority targets & co-panelists',
  'tier-2': 'Tier 2 — Adjacent tracks & platform builders',
  'tier-3': 'Tier 3 — Worth catching in the hallway',
  unranked: 'Unranked / Needs disambiguation',
}

function EventPage() {
  const { id } = Route.useParams()

  const { data: events } = useLiveQuery({
    query: (q) => q.from({ e: eventsCollection }),
  })
  const { data: people } = useLiveQuery({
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
  const [importStatus, setImportStatus] = useState<string | null>(null)

  async function handleImport(e: React.FormEvent) {
    e.preventDefault()
    setImportStatus('Staging speaker map into /review…')
    try {
      const res = (await callOp({
        data: {
          name: 'import_people',
          input: { markdown: markdownInput, eventId: id },
        },
      })) as { importedCount?: number }
      setImportStatus(
        `Staged ${res.importedCount ?? 0} speaker(s) into /review under actor "import".`,
      )
    } catch (err) {
      setImportStatus(
        err instanceof Error ? err.message : 'Speaker-map import failed.',
      )
    }
  }

  return (
    <CrmShell active="summit">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
        <div>
          <p className="text-xs font-bold tracking-widest text-amber-700 uppercase">
            Conference Target Map
          </p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            {event?.name ?? id}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {event?.startsAt ?? 'Nov 16–17, 2026'}
            {event?.location ? ` · ${event.location}` : ''} — grouped by tier,
            leading with what each speaker does and Jack&apos;s hook.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowImporter((v) => !v)}
          className="rounded-lg border border-stone-300 bg-stone-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-stone-100"
        >
          {showImporter ? 'Hide Markdown Importer' : 'Import Speaker-Map Markdown'}
        </button>
      </div>

      {showImporter && (
        <form
          onSubmit={(e) => void handleImport(e)}
          className="mb-6 rounded-2xl border border-amber-300 bg-amber-50/70 p-5"
        >
          <h2 className="text-sm font-bold text-slate-900">
            Import Speaker Map via Governance (`import_people` op → `/review`)
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Paste a Markdown table (`| Name | Role / Org | Talk | Tier | Hook |
            Source URL |`). Every row is staged in `/review` with{' '}
            <code>actor: &apos;import&apos;</code>.
          </p>
          <textarea
            rows={4}
            value={markdownInput}
            onChange={(e) => setMarkdownInput(e.target.value)}
            className="mt-3 w-full rounded-xl border border-stone-300 bg-white p-3 font-mono text-xs"
          />
          <div className="mt-3 flex items-center justify-between">
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Stage import to /review
            </button>
            {importStatus && (
              <span className="text-xs font-medium text-amber-950">
                {importStatus}{' '}
                <Link to="/review" className="underline">
                  Open /review →
                </Link>
              </span>
            )}
          </div>
        </form>
      )}

      <div className="space-y-8">
        {TIER_ORDER.map((tier) => {
          const rows = speakersByTier[tier] ?? []
          if (rows.length === 0) return null
          return (
            <section key={tier} aria-label={TIER_TITLES[tier]}>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">
                  {TIER_TITLES[tier]}
                </h2>
                <span className="text-xs font-medium text-slate-500">
                  {rows.length} speaker{rows.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="space-y-3">
                {rows.map(
                  ({ person, talk, orgName, talkedCount, lastTalked }) => {
                    const pid = String(person.id)
                    const talked = talkedCount > 0
                    return (
                      <article
                        key={pid}
                        className="flex flex-col justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center"
                      >
                        <div className="flex items-start gap-3.5">
                          {person.photo ? (
                            <img
                              src={person.photo}
                              alt={person.name}
                              className="h-14 w-14 shrink-0 rounded-2xl object-cover ring-1 ring-stone-200"
                            />
                          ) : (
                            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-800 text-base font-bold text-white">
                              {person.name
                                .split(' ')
                                .map((n) => n[0])
                                .join('')
                                .slice(0, 2)}
                            </div>
                          )}

                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <TierBadge tier={person.tier} />
                              <Link
                                to="/people/$id"
                                params={{ id: pid }}
                                className="text-base font-bold text-slate-900 hover:text-amber-800"
                              >
                                {person.headline}
                              </Link>
                            </div>
                            <p className="mt-0.5 text-xs font-semibold text-slate-700">
                              {person.name}
                              {orgName ? ` · ${orgName}` : ''}
                              {person.location ? ` · ${person.location}` : ''}
                            </p>
                            {talk && (
                              <div className="mt-2 text-xs text-slate-700">
                                <p className="font-semibold text-slate-900">
                                  Talk: &ldquo;{talk.title}&rdquo;
                                </p>
                                {talk.hook && (
                                  <p className="mt-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-amber-950">
                                    <strong>Hook:</strong> {talk.hook}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end">
                          <span
                            aria-label={
                              talked ? 'Talked with speaker' : 'Not talked yet'
                            }
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${
                              talked
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-stone-100 text-stone-600'
                            }`}
                          >
                            {talked
                              ? `✓ Talked (${lastTalked})`
                              : '○ Not talked yet'}
                          </span>
                          <Link
                            to="/people/$id"
                            params={{ id: pid }}
                            className="text-xs font-semibold text-amber-800 underline"
                          >
                            Open card →
                          </Link>
                        </div>
                      </article>
                    )
                  },
                )}
              </div>
            </section>
          )
        })}
      </div>
    </CrmShell>
  )
}
