/**
 * `/stale` — the CRM's chore list (§3, §5.2, §6).
 *
 * Lists:
 * 1. People in `needs-disambiguation` (same-name stops where the agent staged
 *    a candidate note and waited for human selection).
 * 2. People whose `enrichmentStatus === 'stale'` or whose `enrichedAt` is more
 *    than 90 days ago.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useMemo, useState } from 'react'
import { agentChat } from '@tanstack/cms-api/start'
import { peopleCollection } from '../db'
import { CrmShell, StatusBadge, TierBadge } from '../components/crm-shell'

export const Route = createFileRoute('/stale')({
  component: StalePage,
})

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000

export function isPersonStale(
  person: { enrichmentStatus?: string; enrichedAt?: string },
  nowMs = Date.now(),
): boolean {
  if (person.enrichmentStatus === 'stale') return true
  if (!person.enrichedAt) return false
  const parsed = Date.parse(person.enrichedAt)
  if (Number.isNaN(parsed)) return false
  return nowMs - parsed > NINETY_DAYS_MS
}

function StalePage() {
  const { data: people } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })

  const disambiguationList = useMemo(
    () =>
      people.filter((p) => p.enrichmentStatus === 'needs-disambiguation'),
    [people],
  )

  const staleList = useMemo(
    () =>
      people.filter(
        (p) =>
          p.enrichmentStatus !== 'needs-disambiguation' && isPersonStale(p),
      ),
    [people],
  )

  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  async function handleRefreshPerson(id: string, name: string) {
    setStatusMsg(`Running diff-only refresh for ${name}…`)
    try {
      const res = await agentChat({
        data: {
          agent: 'enrich',
          messages: [
            {
              role: 'user',
              content: `Refresh-tier diff-only re-enrichment for "${name}" (id: "${id}"). Propose only changed fields and new personSource rows.`,
            },
          ],
        },
      })
      setStatusMsg(res.reply)
    } catch (err) {
      setStatusMsg(
        err instanceof Error
          ? err.message
          : 'Configure ANTHROPIC_API_KEY to run enrichment.',
      )
    }
  }

  return (
    <CrmShell active="stale">
      <div className="mb-6 rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
        <p className="text-xs font-bold tracking-widest text-amber-700 uppercase">
          CRM Hygiene
        </p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">
          Needs Disambiguation & Stale Cards (&gt;90 days)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          The agent never merges or guesses between same-name people (§5.2), and
          cards enriched more than 90 days ago surface here for diff-only
          refresh (§5.4).
        </p>
      </div>

      {statusMsg && (
        <div
          role="status"
          className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950"
        >
          {statusMsg}
        </div>
      )}

      <div className="space-y-8">
        <section>
          <h2 className="mb-3 text-base font-bold text-rose-900">
            Needs Disambiguation ({disambiguationList.length})
          </h2>
          {disambiguationList.length === 0 ? (
            <p className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-slate-500">
              No people waiting on disambiguation.
            </p>
          ) : (
            <div className="space-y-3">
              {disambiguationList.map((p) => {
                const pid = String(p.id)
                return (
                  <article
                    key={pid}
                    className="rounded-2xl border border-rose-200 bg-white p-5 shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={p.enrichmentStatus} />
                          <TierBadge tier={p.tier} />
                        </div>
                        <Link
                          to="/people/$id"
                          params={{ id: pid }}
                          className="mt-1.5 block text-lg font-bold text-slate-900 hover:text-amber-800"
                        >
                          {p.headline}
                        </Link>
                        <p className="text-sm font-semibold text-slate-700">
                          {p.name}
                        </p>
                      </div>
                      <Link
                        to="/people/$id"
                        params={{ id: pid }}
                        className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Resolve candidates →
                      </Link>
                    </div>
                    {p.notes && (
                      <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-rose-50/70 p-3 font-sans text-xs text-rose-950">
                        {p.notes}
                      </pre>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-base font-bold text-slate-900">
            Stale Cards — Enriched &gt; 90 Days Ago ({staleList.length})
          </h2>
          {staleList.length === 0 ? (
            <p className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-slate-500">
              All enriched cards are fresh.
            </p>
          ) : (
            <div className="space-y-3">
              {staleList.map((p) => {
                const pid = String(p.id)
                return (
                  <article
                    key={pid}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status="stale" />
                        <span className="text-xs text-slate-500">
                          Last enriched: {p.enrichedAt ?? 'unknown'}
                        </span>
                      </div>
                      <Link
                        to="/people/$id"
                        params={{ id: pid }}
                        className="mt-1 block text-base font-bold text-slate-900 hover:text-amber-800"
                      >
                        {p.headline}
                      </Link>
                      <p className="text-xs font-semibold text-slate-700">
                        {p.name}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRefreshPerson(pid, p.name)}
                        className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        Refresh (diff-only)
                      </button>
                      <Link
                        to="/people/$id"
                        params={{ id: pid }}
                        className="text-xs font-semibold text-slate-700 underline"
                      >
                        Card →
                      </Link>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </CrmShell>
  )
}
