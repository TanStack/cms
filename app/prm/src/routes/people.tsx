/**
 * `/people` — the home screen (§6).
 *
 * Principle 1: **What-they-do is the primary key in the UI.**
 * Every card leads with photo + headline ("Head of AI Platform, Flo Health —
 * coding-agent memory"), with name secondary.
 *
 * Uses `@tanstack/search-cms` + `@tanstack/search-headless` for faceted
 * filtering over `tier`, `org`, `tags`, `interests`, and `enrichmentStatus`.
 */
import { createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useEffect, useMemo, useState } from 'react'
import { slugify } from '@tanstack/cms-core'
import { agentChat } from '@tanstack/cms-api/start'
import { useCmsAi } from '@tanstack/cms-ui-react'
import { createSearchClient } from '@tanstack/search-client'
import { createSearchStore } from '@tanstack/search-headless'
import { useSearchState } from '@tanstack/search-ui-react'
import type { SearchStore } from '@tanstack/search-headless'
import type { FilterValue, ValueCount } from '@tanstack/search-core'
import type { ReactNode } from 'react'
import {
  groupsCollection,
  organisationsCollection,
  peopleCollection,
} from '../db'
import { ENRICHMENT_STATUS_OPTIONS, TIER_OPTIONS } from '../collections'
import {
  AppShell,
  PageHeader,
  PageMain,
  notifyReviewChanged,
} from '../components/app-shell'
import { PersonCard } from '../components/person-card'
import {
  AI_OFF_REASON,
  AgentBanner,
  AiOffBanner,
  Button,
  EmptyState,
  ErrorState,
  InferredText,
  SkeletonCard,
  cx,
  fieldClass,
  fieldLabelClass,
  statusLabel,
  tierLabel,
} from '../components/ui'
import type { BannerTone } from '../components/ui'
import { searchPeople } from '../search.functions'

export const Route = createFileRoute('/people')({
  component: PeoplePage,
})

interface Banner {
  tone: BannerTone
  busy?: boolean
  title: string
  body: string
}

const FACETS: Array<{
  field: string
  label: string
  order?: ReadonlyArray<string>
}> = [
  { field: 'groups', label: 'Groups & events' },
  { field: 'tier', label: 'Priority tier', order: TIER_OPTIONS },
  { field: 'org', label: 'Organisation' },
  { field: 'tags', label: 'Tags' },
  { field: 'interests', label: 'Interests · inferred' },
  {
    field: 'enrichmentStatus',
    label: 'Enrichment status',
    order: ENRICHMENT_STATUS_OPTIONS,
  },
]

function PeoplePage() {
  const [search] = useState(() => {
    const client = createSearchClient({
      transport: (request) => searchPeople({ data: request }),
    })
    return createSearchStore({
      query: client.search,
      facets: [
        'groups',
        'tier',
        'org',
        'tags',
        'interests',
        'enrichmentStatus',
      ],
      initial: { limit: 24 },
    })
  })
  const state = useSearchState(search)
  const ai = useCmsAi()

  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })
  const { data: groups } = useLiveQuery({
    query: (q) => q.from({ g: groupsCollection }),
  })
  const orgLabels = useMemo(() => {
    const map: Record<string, string> = {}
    for (const org of orgs) {
      if (org.id) map[String(org.id)] = org.name
    }
    return map
  }, [orgs])
  const groupLookup = useMemo(() => {
    const map: Record<
      string,
      {
        id: string
        name: string
        color?: 'sea' | 'sun' | 'leaf' | 'clay' | 'plum' | 'ink'
      }
    > = {}
    for (const g of groups) {
      if (g.id) {
        map[String(g.id)] = {
          id: String(g.id),
          name: g.name,
          color: g.color,
        }
      }
    }
    return map
  }, [groups])

  const [newName, setNewName] = useState('')
  const [newHint, setNewHint] = useState('')
  const [banner, setBanner] = useState<Banner | null>(null)
  const [firstLoadDone, setFirstLoadDone] = useState(false)

  useEffect(() => {
    void search.refresh().finally(() => setFirstLoadDone(true))
    return () => search.cancel()
  }, [search])

  const loading = (state.isLoading || !firstLoadDone) && !state.hits.length

  function facetText(field: string, value: FilterValue): string {
    const v = String(value)
    if (field === 'groups') return groupLookup[v]?.name ?? v
    if (field === 'tier') return tierLabel(v)
    if (field === 'enrichmentStatus') return statusLabel(v)
    if (field === 'org') return orgLabels[v] ?? v
    if (field === 'tags') return `#${v}`
    return v
  }

  async function handleQuickAdd(e: React.FormEvent) {
    e.preventDefault()
    const cleanName = newName.trim()
    if (!cleanName) return
    const id = slugify(cleanName)
    const hint = newHint.trim()
    try {
      peopleCollection.insert({
        id,
        name: cleanName,
        headline: hint || 'Pending enrichment — added by hand',
        tier: 'unranked',
        enrichmentStatus: 'new',
        published: true,
      })
    } catch (err) {
      setBanner({
        tone: 'alert',
        title: `Couldn't add ${cleanName}.`,
        body: err instanceof Error ? err.message : 'The CMS rejected the card.',
      })
      return
    }
    setNewName('')
    setNewHint('')
    setTimeout(() => void search.refresh(), 300)

    if (!ai.text) {
      setBanner({
        tone: 'neutral',
        title: `Added ${cleanName}.`,
        body: "Snoop is off because AI isn't configured, so the card has only what you typed.",
      })
      return
    }

    setBanner({
      tone: 'info',
      busy: true,
      title: `Snooping on ${cleanName}.`,
      body: 'Findings land in Review. Nothing is saved until you approve it.',
    })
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
      setBanner({
        tone: 'info',
        title: `Snoop finished for ${cleanName}.`,
        body: 'Findings are staged in Review. Nothing is saved until you approve it.',
      })
    } catch (err) {
      setBanner({
        tone: 'alert',
        title: 'Snoop stopped.',
        body: `${cleanName} was saved, but enrichment failed: ${
          err instanceof Error ? err.message : 'unknown error'
        }`,
      })
    } finally {
      notifyReviewChanged()
    }
  }

  const sortValue =
    typeof state.sort === 'object'
      ? `${state.sort.field}:${state.sort.dir}`
      : 'relevance'

  return (
    <AppShell active="people">
      <PageMain className="gap-6">
        <PageHeader
          eyebrow="Recall by what they do"
          title="People in your orbit."
          aside={
            <form
              onSubmit={(e) => void handleQuickAdd(e)}
              aria-label="Quick add"
              className="flex flex-wrap items-end gap-2 rounded-card border border-line bg-surface p-3 shadow-card"
            >
              <label className={fieldLabelClass}>
                Name
                <input
                  type="text"
                  placeholder="Sunil Pai"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className={cx(fieldClass, 'w-[150px]')}
                />
              </label>
              <label className={fieldLabelClass}>
                Hint
                <input
                  type="text"
                  placeholder="Cloudflare, PartyKit"
                  value={newHint}
                  onChange={(e) => setNewHint(e.target.value)}
                  className={cx(fieldClass, 'w-[180px]')}
                />
              </label>
              <span title={ai.text ? undefined : AI_OFF_REASON}>
                <Button type="submit">
                  <PlusIcon />
                  {ai.text ? 'Add & Snoop' : 'Add'}
                </Button>
              </span>
            </form>
          }
        />

        {!ai.text ? <AiOffBanner /> : null}

        {banner ? (
          <AgentBanner
            tone={banner.tone}
            busy={banner.busy}
            title={banner.title}
          >
            {banner.body}
          </AgentBanner>
        ) : null}

        <label className="relative block">
          <span className="sr-only">Search people by what they do</span>
          <SearchIcon />
          <input
            type="search"
            value={state.text}
            onChange={(e) => search.setText(e.target.value)}
            placeholder="Try “durable state”, “coding-agent memory”, “PartyKit”, “monorepo”, “guitar”"
            className="h-16 w-full rounded-full border border-field bg-surface pr-6 pl-[58px] text-base text-ink shadow-soft placeholder:text-ink-3/80 sm:text-lg"
          />
        </label>

        <div className="flex flex-wrap items-start gap-8">
          <aside
            aria-label="Filters"
            className="flex max-w-[260px] min-w-0 flex-[1_1_220px] flex-col gap-[22px]"
          >
            {FACETS.map((f) => (
              <FacetGroup
                key={f.field}
                search={search}
                field={f.field}
                label={f.label}
                order={f.order}
                format={(value) =>
                  f.field === 'interests' ? (
                    <InferredText>{String(value)}</InferredText>
                  ) : (
                    facetText(f.field, value)
                  )
                }
              />
            ))}
            <button
              type="button"
              onClick={() => search.clearFacets()}
              className="min-h-10 self-start rounded-full border border-field px-3.5 text-[13px] font-medium text-ink-2 hover:border-ink-2 hover:bg-surface"
            >
              Clear all filters
            </button>
          </aside>

          <section
            aria-label="Results"
            className="flex min-w-0 flex-[999_1_560px] flex-col gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  role="status"
                  aria-live="polite"
                  className="font-display text-lg font-bold"
                >
                  {loading
                    ? 'Searching…'
                    : `${state.total} ${state.total === 1 ? 'person' : 'people'}`}
                </span>
                <ActiveFilterChips search={search} format={facetText} />
              </div>
              <label className="flex items-center gap-2 text-[13px] text-ink-2">
                Sort
                <select
                  aria-label="Sort people"
                  className="h-10 rounded-field border border-field bg-surface px-2.5 text-sm font-medium text-ink"
                  value={sortValue}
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
                  <option value="tier:asc">Tier 1 first</option>
                  <option value="lastContactAt:desc">Recent contact</option>
                  <option value="name:asc">Name A–Z</option>
                </select>
              </label>
            </div>

            {state.error ? (
              <ErrorState
                title="Couldn't load people."
                message={state.error.message}
                onRetry={() => void search.refresh()}
              />
            ) : loading ? (
              <div
                role="status"
                className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4"
              >
                <span className="sr-only">Loading people…</span>
                {Array.from({ length: 6 }, (_, i) => (
                  <SkeletonCard key={i} />
                ))}
              </div>
            ) : state.hits.length === 0 ? (
              <EmptyState title="Nobody matches that yet.">
                Try a different topic, or clear the filters.
              </EmptyState>
            ) : (
              <ul
                aria-busy={state.isLoading}
                className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4 p-0"
              >
                {state.hits.map(({ id, doc }) => {
                  const orgId = doc.org ? String(doc.org) : ''
                  const docGroups = Array.isArray(doc.groups)
                    ? doc.groups
                        .map((gid) => groupLookup[String(gid)])
                        .filter((g): g is NonNullable<typeof g> => Boolean(g))
                    : []
                  return (
                    <li key={id} className="min-w-0">
                      <PersonCard
                        person={{
                          id,
                          name: String(doc.name ?? id),
                          aliases: Array.isArray(doc.aliases)
                            ? doc.aliases.map(String)
                            : [],
                          pronouns: doc.pronouns ? String(doc.pronouns) : null,
                          photoUrl: doc.photo ? String(doc.photo) : null,
                          headline: doc.headline ? String(doc.headline) : null,
                          organisation: orgId
                            ? (orgLabels[orgId] ?? orgId)
                            : null,
                          location: doc.location ? String(doc.location) : null,
                          groups: docGroups,
                          tags: Array.isArray(doc.tags)
                            ? doc.tags.map(String)
                            : [],
                          interests: Array.isArray(doc.interests)
                            ? doc.interests.map(String)
                            : [],
                          tier: doc.tier ? String(doc.tier) : 'unranked',
                          enrichmentStatus: doc.enrichmentStatus
                            ? String(doc.enrichmentStatus)
                            : 'new',
                          interactionCount: doc.lastContactAt ? 1 : 0,
                          lastContact: doc.lastContactAt
                            ? String(doc.lastContactAt)
                            : null,
                        }}
                      />
                    </li>
                  )
                })}
              </ul>
            )}

            <Pager search={search} />
          </section>
        </div>
      </PageMain>
    </AppShell>
  )
}

function FacetGroup<Doc>({
  search,
  field,
  label,
  order,
  format,
}: {
  search: SearchStore<Doc>
  field: string
  label: string
  order?: ReadonlyArray<string>
  format: (value: FilterValue) => ReactNode
}) {
  const state = useSearchState(search)
  const selection = search
    .getSelections()
    .find((item) => item.field === field)?.filter
  const selected = selection && 'in' in selection ? selection.in : []
  const values = (state.facetCounts[field] ?? []).filter(
    (item): item is ValueCount => 'value' in item,
  )
  // Keep selected values removable even when refinement gives them zero results.
  for (const value of selected)
    if (!values.some((item) => item.value === value))
      values.push({ value, count: 0 })
  values.sort((a, b) =>
    order
      ? order.indexOf(String(a.value)) - order.indexOf(String(b.value))
      : b.count - a.count,
  )
  const [expanded, setExpanded] = useState(false)
  if (values.length === 0) return null
  const visible =
    expanded || values.length <= FACET_LIMIT
      ? values
      : values.filter(
          (item, i) => i < FACET_LIMIT || selected.includes(item.value),
        )

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-0.5 border-0 p-0">
      <legend className="pb-2 font-mono text-[11px] font-semibold tracking-[1.5px] text-ink-3 uppercase">
        {label}
      </legend>
      {visible.map(({ value, count }) => (
        <label
          key={JSON.stringify(value)}
          className="flex min-h-[34px] cursor-pointer items-center gap-2.5 text-sm text-ink"
        >
          <input
            type="checkbox"
            checked={selected.includes(value)}
            onChange={() => search.toggleFacet(field, value)}
            className="m-0 size-4 shrink-0 accent-sea"
          />
          <span className="min-w-0 flex-auto truncate">{format(value)}</span>
          <span className="font-mono text-xs text-ink-3">{count}</span>
        </label>
      ))}
      {values.length > FACET_LIMIT ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="min-h-[34px] self-start text-[13px] font-semibold text-sea hover:text-ink"
        >
          {expanded ? 'Show fewer' : `Show all ${values.length}`}
        </button>
      ) : null}
    </fieldset>
  )
}

const FACET_LIMIT = 8

function ActiveFilterChips<Doc>({
  search,
  format,
}: {
  search: SearchStore<Doc>
  format: (field: string, value: FilterValue) => string
}) {
  useSearchState(search)
  const chips: Array<{
    key: string
    label: string
    inferred: boolean
    remove: () => void
  }> = []
  if (search.getQueryFilter()) {
    chips.push({
      key: 'query',
      label: 'Query filter',
      inferred: false,
      remove: () => search.clearQueryFilter(),
    })
  }
  for (const { field, filter } of search.getSelections()) {
    if ('in' in filter) {
      for (const value of filter.in) {
        chips.push({
          key: `${field}:${JSON.stringify(value)}`,
          label: format(field, value),
          inferred: field === 'interests',
          remove: () => search.toggleFacet(field, value),
        })
      }
    } else {
      chips.push({
        key: field,
        label: field,
        inferred: false,
        remove: () => search.removeFacet(field),
      })
    }
  }
  if (chips.length === 0) return null
  return (
    <ul
      aria-label="Active filters"
      className="m-0 flex list-none flex-wrap gap-2 p-0"
    >
      {chips.map((chip) => (
        <li
          key={chip.key}
          className={cx(
            'inline-flex h-[30px] items-center gap-1.5 rounded-full bg-ink pr-1.5 pl-3 text-[13px] font-medium text-white',
            chip.inferred && 'border border-dashed border-plum',
          )}
        >
          {chip.label}
          {chip.inferred ? <em className="opacity-80">(inferred)</em> : null}
          <button
            type="button"
            onClick={chip.remove}
            aria-label={`Remove filter ${chip.label}`}
            className="inline-flex size-[22px] items-center justify-center rounded-full bg-white/20 p-0 text-white hover:bg-white/30"
          >
            <svg
              aria-hidden="true"
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Pager<Doc>({ search }: { search: SearchStore<Doc> }) {
  const state = useSearchState(search)
  const page = Math.floor(state.offset / state.limit)
  const pages = Math.max(1, Math.ceil(state.total / state.limit))
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between gap-3 pt-2"
    >
      <Button
        variant="outline"
        disabled={page === 0 || state.isLoading}
        onClick={() => search.setPage(page - 1)}
        className="font-medium"
      >
        ← Previous
      </Button>
      <span className="font-mono text-xs text-ink-3">
        Page {page + 1} of {pages}
      </span>
      <Button
        variant="outline"
        disabled={page + 1 >= pages || state.isLoading}
        onClick={() => search.setPage(page + 1)}
        className="font-medium"
      >
        Next →
      </Button>
    </nav>
  )
}

function PlusIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      className="pointer-events-none absolute top-1/2 left-[22px] -translate-y-1/2 text-ink-2"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  )
}
