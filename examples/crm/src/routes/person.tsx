/**
 * `/people/$id` — the person card (§6).
 *
 * Displays:
 * - Photo + What they do (`headline`) as the hero header, then Name & Org/Role
 * - Every enriched field with its provenance badge (`high`, `medium`,
 *   `low / inferred`) or "no source — added by Jack / inferred" (§2.3)
 * - Interests always labelled `inferred (low confidence)` (§4)
 * - Talks at conferences + Jack's hook
 * - Interaction timeline ("have I talked with X?") + one-tap **Log interaction**
 * - Deep-snoop Markdown `notes` (§5.6) + one-tap **Enrich** button
 * - Full Sources table listing every `personSource` row for this person
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useMemo, useState } from 'react'
import { Markdown } from '@tanstack/cms-ui-react'
import { agentChat } from '@tanstack/cms-api/start'
import {
  eventsCollection,
  interactionsCollection,
  organisationsCollection,
  peopleCollection,
  personSourcesCollection,
  talksCollection,
} from '../db'
import { INTERACTION_KIND_OPTIONS } from '../collections'
import {
  ConfidenceBadge,
  CrmShell,
  StatusBadge,
  TierBadge,
} from '../components/crm-shell'

export const Route = createFileRoute('/people/$id')({
  component: PersonDetailPage,
})

const TRACKED_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'headline', label: 'What they do' },
  { key: 'org', label: 'Organisation' },
  { key: 'role', label: 'Role' },
  { key: 'location', label: 'Location' },
  { key: 'website', label: 'Personal site' },
  { key: 'github', label: 'GitHub' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'bluesky', label: 'Bluesky' },
  { key: 'xHandle', label: 'X (stored fact)' },
  { key: 'interests', label: 'Interests (inferred)' },
  { key: 'notes', label: 'Deep-snoop notes' },
]

function PersonDetailPage() {
  const { id } = Route.useParams()

  const { data: people, isLoading } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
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
  const personTalks = useMemo(
    () => talks.filter((t) => String(t.speaker) === id),
    [talks, id],
  )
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
  const [enriching, setEnriching] = useState(false)
  const [enrichMessage, setEnrichMessage] = useState<string | null>(null)

  if (isLoading) {
    return (
      <CrmShell active="people">
        <p className="text-sm text-slate-500">Loading person card…</p>
      </CrmShell>
    )
  }

  if (!person) {
    return (
      <CrmShell active="people">
        <div className="rounded-2xl border border-stone-200 bg-white p-8">
          <h1 className="text-xl font-bold">Not in the CRM: {id}</h1>
          <p className="mt-2 text-sm text-slate-600">
            No person card with id <code>{id}</code> exists yet.
          </p>
          <Link
            to="/people"
            className="mt-4 inline-block text-sm font-semibold text-amber-700 underline"
          >
            ← Back to /people
          </Link>
        </div>
      </CrmShell>
    )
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
      event: 'ai-coding-summit-2026',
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
    setEnrichMessage(
      `Running ${depth === 'deep' ? 'deep snoop ($1.00 cap)' : 'diff-only refresh ($0.25 cap)'} via enrichment-agent…`,
    )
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
      setEnrichMessage(res.reply)
    } catch (err) {
      setEnrichMessage(
        err instanceof Error
          ? err.message
          : 'Enrichment requires ANTHROPIC_API_KEY (and EXA_API_KEY for live web search).',
      )
    } finally {
      setEnriching(false)
    }
  }

  return (
    <CrmShell active="people">
      <div className="mb-4 flex items-center justify-between">
        <Link
          to="/people"
          className="text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          ← All people
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={enriching}
            onClick={() => void handleEnrich('deep')}
            className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-amber-700 disabled:opacity-50"
          >
            {enriching ? 'Snooping…' : 'Enrich (Deep Snoop)'}
          </button>
          <button
            type="button"
            disabled={enriching}
            onClick={() => void handleEnrich('refresh')}
            className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-stone-100 disabled:opacity-50"
          >
            Refresh diff
          </button>
          <Link
            to="/edit/$collection/$id"
            params={{ collection: 'person', id }}
            className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-stone-100"
          >
            Edit in CMS
          </Link>
        </div>
      </div>

      {enrichMessage && (
        <div
          role="status"
          className="mb-4 flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950"
        >
          <span>{enrichMessage}</span>
          <Link to="/review" className="ml-4 shrink-0 font-semibold underline">
            Review staged diff →
          </Link>
        </div>
      )}

      {/* Hero card: What-they-do FIRST */}
      <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          {person.photo ? (
            <img
              src={person.photo}
              alt={person.name}
              className="h-24 w-24 shrink-0 rounded-2xl object-cover ring-1 ring-stone-200"
            />
          ) : (
            <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl bg-slate-800 text-2xl font-bold text-white">
              {person.name
                .split(' ')
                .map((p) => p[0])
                .join('')
                .slice(0, 2)}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <TierBadge tier={person.tier} />
              <StatusBadge status={person.enrichmentStatus} />
              {personInteractions.length > 0 ? (
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
                  ✓ Talked ({personInteractions.length}×, last{' '}
                  {personInteractions[0]?.date})
                </span>
              ) : (
                <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-600">
                  Not talked yet
                </span>
              )}
            </div>

            {/* Primary recall headline */}
            <h1 className="mt-2 text-xl font-bold text-slate-900 sm:text-2xl">
              {person.headline}
            </h1>

            <p className="mt-1 text-base font-semibold text-slate-700">
              {person.name}
              {person.role ? ` · ${person.role}` : ''}
              {org ? ` @ ${org.name}` : ''}
              {person.location ? ` · ${person.location}` : ''}
            </p>

            {/* Socials & public links */}
            <div className="mt-3 flex flex-wrap gap-3 text-xs font-medium text-amber-800">
              {person.website && (
                <a
                  href={person.website}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  Website ↗
                </a>
              )}
              {person.github && (
                <a
                  href={`https://github.com/${person.github.replace(/^@/, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  GitHub (@{person.github.replace(/^@/, '')}) ↗
                </a>
              )}
              {person.bluesky && (
                <a
                  href={`https://bsky.app/profile/${person.bluesky.replace(/^@/, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  Bluesky ({person.bluesky}) ↗
                </a>
              )}
              {person.linkedin && (
                <a
                  href={person.linkedin}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  LinkedIn ↗
                </a>
              )}
              {person.xHandle && (
                <span
                  title="Stored fact from allowed profile; X is never used as a sourcing channel (§2.4)"
                  className="text-slate-500"
                >
                  X: {person.xHandle} (stored fact only)
                </span>
              )}
            </div>

            {/* Interests (always labelled inferred per §4) */}
            {person.interests && person.interests.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-500">
                  Interests (inferred):
                </span>
                {person.interests.map((interest) => (
                  <span
                    key={interest}
                    className="rounded-md border border-purple-200 bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-900"
                  >
                    {interest} · inferred
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1.35fr_1fr]">
        <div className="space-y-6">
          {/* Deep-snoop narrative notes (§5.6) */}
          <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Deep-Snoop Notes & Conversation Starters
              </h2>
              {sourceByField.get('notes') ? (
                <ConfidenceBadge
                  confidence={sourceByField.get('notes')?.confidence}
                />
              ) : (
                <span className="text-xs text-slate-500">
                  no source — added by Jack / inferred
                </span>
              )}
            </div>
            {person.notes ? (
              <div className="prose prose-sm max-w-none text-slate-800 [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:text-sm [&_h2]:font-bold [&_h2]:uppercase [&_h2]:tracking-wider [&_h2]:text-amber-800 [&_ul]:list-disc [&_ul]:pl-5">
                <Markdown>{person.notes}</Markdown>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                No notes yet. Click <strong>Enrich (Deep Snoop)</strong> to
                gather career timeline, projects, shared people, and
                conversation starters.
              </p>
            )}
          </section>

          {/* Field-by-field provenance table (§2.3 & §4) */}
          <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">
              Per-Field Provenance (`personSource`)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Every enriched field traces to an allowed public URL, or is
              explicitly labelled unsourced (§2.3).
            </p>
            <div className="mt-4 divide-y divide-stone-100 text-xs">
              {TRACKED_FIELDS.map(({ key, label }) => {
                const rawVal = (person as unknown as Record<string, unknown>)[
                  key
                ]
                const hasVal =
                  rawVal !== undefined &&
                  rawVal !== null &&
                  rawVal !== '' &&
                  (!Array.isArray(rawVal) || rawVal.length > 0)
                if (!hasVal) return null
                const src = sourceByField.get(key)
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div>
                      <span className="font-semibold text-slate-800">
                        {label}
                      </span>{' '}
                      <span className="text-slate-400">({key})</span>
                    </div>
                    {src ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <ConfidenceBadge
                          confidence={
                            key === 'interests' ? 'low' : src.confidence
                          }
                        />
                        <a
                          href={src.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="max-w-xs truncate text-amber-800 underline"
                        >
                          {src.sourceUrl}
                        </a>
                        <span className="text-slate-400">
                          ({src.fetchedAt})
                        </span>
                      </div>
                    ) : (
                      <span className="rounded bg-stone-100 px-2 py-0.5 font-medium text-stone-600">
                        no source — added by Jack / inferred
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        </div>

        <div className="space-y-6">
          {/* Conference Talks & Hook */}
          <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">
              Talks & Jack&apos;s Hook
            </h2>
            {personTalks.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">
                No talks linked to this person.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {personTalks.map((t) => {
                  const ev = events.find(
                    (e) => String(e.id) === String(t.event),
                  )
                  return (
                    <li
                      key={t.id}
                      className="rounded-xl border border-stone-200 bg-stone-50 p-3.5"
                    >
                      <p className="text-sm font-bold text-slate-900">
                        {t.title}
                      </p>
                      {ev && (
                        <Link
                          to="/events/$id"
                          params={{ id: String(ev.id) }}
                          className="mt-0.5 inline-block text-xs font-medium text-amber-800 underline"
                        >
                          {ev.name} ({ev.startsAt})
                        </Link>
                      )}
                      {t.hook && (
                        <p className="mt-2 rounded-lg bg-amber-50/80 p-2.5 text-xs text-amber-950">
                          <strong>Jack&apos;s hook:</strong> {t.hook}
                        </p>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {/* Interaction timeline + Log interaction form */}
          <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">
              Interactions (&ldquo;Have I talked with {person.name}?&rdquo;)
            </h2>

            <form
              onSubmit={handleLogInteraction}
              aria-label="Log interaction"
              className="mt-3 space-y-2.5 rounded-xl border border-stone-200 bg-stone-50 p-3.5"
            >
              <div className="flex gap-2">
                <select
                  aria-label="Interaction kind"
                  value={kind}
                  onChange={(e) =>
                    setKind(
                      e.target.value as (typeof INTERACTION_KIND_OPTIONS)[number],
                    )
                  }
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                >
                  {INTERACTION_KIND_OPTIONS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="One-line summary (e.g. Met after Tuesday panel)"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  className="flex-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Optional follow-up action…"
                  value={followUp}
                  onChange={(e) => setFollowUp(e.target.value)}
                  className="flex-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Log interaction
                </button>
              </div>
            </form>

            {personInteractions.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">
                No interactions logged yet.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {personInteractions.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-xl border border-stone-200 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 font-semibold uppercase text-slate-700">
                        {item.kind}
                      </span>
                      <span>{item.date}</span>
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-slate-900">
                      {item.summary}
                    </p>
                    {item.followUp && (
                      <p className="mt-1 text-amber-800">
                        <strong>Follow-up:</strong> {item.followUp}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </CrmShell>
  )
}
