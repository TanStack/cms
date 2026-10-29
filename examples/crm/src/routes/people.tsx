/**
 * `/people` — the home screen (§6).
 *
 * Principle 1: **What-they-do is the primary key in the UI.**
 * Every card leads with photo + headline ("Head of AI Platform, Flo Health —
 * coding-agent memory"), with name secondary.
 *
 * Uses `@tanstack/search-cms` + `@tanstack/search-headless` +
 * `@tanstack/search-ui-react` for faceted filtering over `tier`, `org`, `tags`,
 * `interests`, and `enrichmentStatus`.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useEffect, useMemo, useState } from 'react'
import { slugify } from '@tanstack/cms-core'
import { agentChat } from '@tanstack/cms-api/start'
import { createSearchClient } from '@tanstack/search-client'
import { createSearch } from '@tanstack/search-headless'
import {
  ActiveFilters,
  FacetList,
  Pagination,
  ResultCount,
  Results,
  SearchInput,
  useSearchState,
} from '@tanstack/search-ui-react'
import { organisationsCollection, peopleCollection } from '../db'
import { CrmShell, StatusBadge, TierBadge } from '../components/crm-shell'
import { searchPeople } from '../search.functions'
import '../styles.css'

export const Route = createFileRoute('/people')({
  component: PeoplePage,
})

function PeoplePage() {
  const [search] = useState(() => {
    const client = createSearchClient({
      transport: (request) => searchPeople({ data: request }),
    })
    return createSearch({
      query: client.search,
      facets: ['tier', 'org', 'tags', 'interests', 'enrichmentStatus'],
      initial: { limit: 24 },
    })
  })
  const state = useSearchState(search)

  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })
  const orgLabels = useMemo(() => {
    const map: Record<string, string> = {}
    for (const org of orgs) {
      if (org.id) map[String(org.id)] = org.name
    }
    return map
  }, [orgs])

  const [newName, setNewName] = useState('')
  const [newHint, setNewHint] = useState('')
  const [addingStatus, setAddingStatus] = useState<string | null>(null)

  useEffect(() => {
    void search.refresh()
    return () => search.cancel()
  }, [search])

  async function handleQuickAdd(e: React.FormEvent) {
    e.preventDefault()
    const cleanName = newName.trim()
    if (!cleanName) return
    const id = slugify(cleanName)
    const hint = newHint.trim()
    setAddingStatus(`Adding ${cleanName}…`)
    try {
      peopleCollection.insert({
        id,
        name: cleanName,
        headline: hint || 'Pending enrichment — added by hand',
        tier: 'unranked',
        enrichmentStatus: 'new',
        published: true,
      })
      setNewName('')
      setNewHint('')
      setAddingStatus(
        `Added "${cleanName}". Triggering deep-snoop enrichment (staged to /review)…`,
      )
      try {
        await agentChat({
          data: {
            agent: 'enrich',
            messages: [
              {
                role: 'user',
                content: `Deep-snoop enrich "${cleanName}" (id: "${id}"${hint ? `, hint: "${hint}"` : ''}). Stage field updates and personSource provenance rows for review.`,
              },
            ],
          },
        })
        setAddingStatus(
          `Deep snoop for "${cleanName}" staged in /review for approval.`,
        )
      } catch {
        setAddingStatus(
          `Saved "${cleanName}" (configure ANTHROPIC_API_KEY + EXA_API_KEY or click Enrich on the card to run deep snoop).`,
        )
      }
      setTimeout(() => void search.refresh(), 300)
    } catch (err) {
      setAddingStatus(
        err instanceof Error ? err.message : 'Could not add person.',
      )
    }
  }

  return (
    <CrmShell active="people">
      <div className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs md:flex-row md:items-center">
        <div>
          <p className="text-xs font-bold tracking-widest text-amber-700 uppercase">
            Recall by what they do
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            People in your orbit
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Search by what they build, their talk topic, company, or role first
            — name second.
          </p>
        </div>

        <form
          onSubmit={(e) => void handleQuickAdd(e)}
          aria-label="Add person to snoop"
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            placeholder="Name (e.g. Sunil Pai)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Hint (e.g. Cloudflare, PartyKit)"
            value={newHint}
            onChange={(e) => setNewHint(e.target.value)}
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            + Add & Snoop
          </button>
        </form>
      </div>

      {addingStatus && (
        <div
          role="status"
          className="mb-4 flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-950"
        >
          <span>{addingStatus}</span>
          <Link to="/review" className="font-semibold underline">
            Open /review →
          </Link>
        </div>
      )}

      <div className="mb-6">
        <SearchInput
          search={search}
          label="Search by what they do, role, project, or name"
          placeholder="Try 'durable state', 'coding-agent memory', 'PartyKit', 'monorepo', 'guitar'…"
          className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-base shadow-xs"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="crm-facets rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
          <FacetList search={search} field="tier" label="Priority Tier" />
          <FacetList search={search} field="org" label="Organisation" />
          <FacetList search={search} field="tags" label="Tags" />
          <FacetList search={search} field="interests" label="Interests" />
          <FacetList
            search={search}
            field="enrichmentStatus"
            label="Enrichment Status"
          />
          <button
            type="button"
            onClick={() => search.clearFacets()}
            className="mt-2 w-full rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-stone-100"
          >
            Clear all filters
          </button>
        </aside>

        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
            <ResultCount search={search} />
            <div className="flex items-center gap-2">
              <label htmlFor="crm-sort" className="text-xs font-medium">
                Sort:
              </label>
              <select
                id="crm-sort"
                aria-label="Sort people"
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs"
                value={
                  typeof state.sort === 'object'
                    ? `${state.sort.field}:${state.sort.dir}`
                    : 'relevance'
                }
                onChange={(e) => {
                  const val = e.target.value
                  if (val === 'relevance') search.setSort('relevance')
                  else {
                    const [field, dir] = val.split(':')
                    search.setSort({
                      field: field!,
                      dir: dir === 'desc' ? 'desc' : 'asc',
                    })
                  }
                }}
              >
                <option value="relevance">Relevance</option>
                <option value="tier:asc">Priority tier (Tier 1 first)</option>
                <option value="lastContactAt:desc">Recent contact</option>
                <option value="name:asc">Name (A–Z)</option>
              </select>
            </div>
          </div>

          <ActiveFilters search={search} />

          <Results
            search={search}
            getKey={(hit) => hit.id}
            className="mt-3 [&>ul]:grid [&>ul]:grid-cols-1 [&>ul]:gap-4 [&>ul]:p-0 [&>ul]:list-none md:[&>ul]:grid-cols-2"
          >
            {({ id, doc }) => {
              const orgId = doc.org ? String(doc.org) : ''
              const orgName = orgId ? (orgLabels[orgId] ?? orgId) : ''
              const tags = Array.isArray(doc.tags) ? doc.tags.map(String) : []
              const interests = Array.isArray(doc.interests)
                ? doc.interests.map(String)
                : []

              return (
                <Link
                  to="/people/$id"
                  params={{ id }}
                  className="group flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 shadow-xs transition hover:border-amber-400 hover:shadow-md"
                >
                  <div>
                    <div className="flex items-start gap-3.5">
                      {doc.photo ? (
                        <img
                          src={String(doc.photo)}
                          alt={String(doc.name)}
                          className="h-14 w-14 shrink-0 rounded-2xl object-cover ring-1 ring-stone-200"
                        />
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-800 text-lg font-bold text-white">
                          {String(doc.name ?? '?')
                            .split(' ')
                            .map((p) => p[0])
                            .join('')
                            .slice(0, 2)}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        {/* What-they-do FIRST (§2.1) */}
                        <p className="text-base leading-snug font-semibold text-slate-900 group-hover:text-amber-800">
                          {String(doc.headline ?? 'No headline yet')}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          <span className="font-bold text-slate-800">
                            {String(doc.name)}
                          </span>
                          {orgName && <span>· {orgName}</span>}
                          {doc.location ? (
                            <span>· {String(doc.location)}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {(tags.length > 0 || interests.length > 0) && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {tags.map((t) => (
                          <span
                            key={t}
                            className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700"
                          >
                            #{t}
                          </span>
                        ))}
                        {interests.map((interest) => (
                          <span
                            key={interest}
                            title="Inferred interest (low confidence)"
                            className="rounded-md border border-purple-200 bg-purple-50 px-2 py-0.5 text-[11px] font-medium text-purple-800"
                          >
                            {interest} (inferred)
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2.5 text-xs text-slate-500">
                    <div className="flex items-center gap-1.5">
                      <TierBadge
                        tier={doc.tier ? String(doc.tier) : 'unranked'}
                      />
                      <StatusBadge
                        status={
                          doc.enrichmentStatus
                            ? String(doc.enrichmentStatus)
                            : 'new'
                        }
                      />
                    </div>
                    <span>
                      {doc.lastContactAt
                        ? `Talked ${String(doc.lastContactAt)}`
                        : 'No interaction logged'}
                    </span>
                  </div>
                </Link>
              )
            }}
          </Results>

          <div className="mt-6">
            <Pagination search={search} />
          </div>
        </section>
      </div>
    </CrmShell>
  )
}
