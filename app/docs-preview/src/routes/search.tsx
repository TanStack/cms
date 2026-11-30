/**
 * `/search` — faceted + full-text search over the corpus. The text query runs
 * through the CMS's built-in FTS (`listDocumentSummaries`); facets (section,
 * framework, nav source) are computed over the matched set and applied
 * client-side. A corpus is a few hundred pages, so one query fetch + in-memory
 * faceting is plenty and keeps the facet counts honest against the query.
 */
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { listDocumentSummaries } from '@tanstack/cms-api/start'
import { Page } from '../components/shell'
import { docHref } from '../lib/links'

interface Hit {
  id: string
  title: string
  slug: string
  section: string
  description?: string
  framework: Array<string>
  navSource: string
}

export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>) => ({
    q: typeof search.q === 'string' ? search.q : '',
  }),
  loaderDeps: ({ search }) => ({ q: search.q }),
  loader: async ({ deps }): Promise<Array<Hit>> => {
    const res = await listDocumentSummaries({
      data: {
        collection: 'page',
        search: deps.q ? deps.q : undefined,
        columns: ['slug', 'section', 'framework', 'navSource', 'description'],
        limit: 500,
      },
    })
    return res.items.map((i) => ({
      id: i.id,
      title: i.title,
      slug: String(i.values?.slug ?? i.id),
      section: String(i.values?.section ?? 'Docs'),
      description:
        typeof i.values?.description === 'string'
          ? i.values.description
          : undefined,
      framework: Array.isArray(i.values?.framework)
        ? (i.values!.framework as Array<string>)
        : [],
      navSource: String(i.values?.navSource ?? 'directory'),
    }))
  },
  component: SearchPage,
})

function countBy(hits: Array<Hit>, pick: (h: Hit) => Array<string>) {
  const counts = new Map<string, number>()
  for (const h of hits)
    for (const v of pick(h)) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )
}

function FacetGroup({
  title,
  options,
  selected,
  onToggle,
}: {
  title: string
  options: Array<[string, number]>
  selected: Set<string>
  onToggle: (v: string) => void
}) {
  if (options.length === 0) return null
  return (
    <div className="mb-5">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--cms-heading,#1c2024)]">
        {title}
      </div>
      <ul className="space-y-1">
        {options.map(([value, count]) => (
          <li key={value}>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--cms-muted,#6b7280)]">
              <input
                type="checkbox"
                checked={selected.has(value)}
                onChange={() => onToggle(value)}
              />
              <span className="flex-1 truncate">{value}</span>
              <span className="tabular-nums opacity-60">{count}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SearchPage() {
  const hits = Route.useLoaderData()
  const { q } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const [text, setText] = useState(q)
  const [sections, setSections] = useState<Set<string>>(new Set())
  const [frameworks, setFrameworks] = useState<Set<string>>(new Set())

  const filtered = useMemo(
    () =>
      hits.filter(
        (h) =>
          (sections.size === 0 || sections.has(h.section)) &&
          (frameworks.size === 0 ||
            h.framework.some((f) => frameworks.has(f)) ||
            (h.framework.length === 0 && frameworks.has('(none)'))),
      ),
    [hits, sections, frameworks],
  )

  const sectionFacets = useMemo(() => countBy(hits, (h) => [h.section]), [hits])
  const frameworkFacets = useMemo(
    () => countBy(hits, (h) => (h.framework.length ? h.framework : ['(none)'])),
    [hits],
  )

  function toggle(
    set: Set<string>,
    setter: (s: Set<string>) => void,
    v: string,
  ) {
    const next = new Set(set)
    next.has(v) ? next.delete(v) : next.add(v)
    setter(next)
  }

  return (
    <Page
      title="Search"
      intro="Faceted + full-text search over the ingested corpus."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          navigate({ search: { q: text } })
        }}
        className="mb-6 flex max-w-[46rem] gap-2"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search the docs…"
          className="flex-1 rounded-md border border-[var(--cms-border,#e6e8eb)] px-3 py-2 text-sm"
        />
        <button
          type="submit"
          className="rounded-md bg-[var(--cms-accent,#3b5bff)] px-4 py-2 text-sm font-medium text-white"
        >
          Search
        </button>
      </form>

      <div className="flex gap-10">
        <div className="hidden w-56 shrink-0 md:block">
          <FacetGroup
            title="Section"
            options={sectionFacets}
            selected={sections}
            onToggle={(v) => toggle(sections, setSections, v)}
          />
          <FacetGroup
            title="Framework"
            options={frameworkFacets}
            selected={frameworks}
            onToggle={(v) => toggle(frameworks, setFrameworks, v)}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="mb-3 text-sm text-[var(--cms-muted,#6b7280)]">
            {filtered.length} result{filtered.length === 1 ? '' : 's'}
            {q ? ` for “${q}”` : ''}
          </div>
          <ul className="space-y-4">
            {filtered.map((h) => (
              <li key={h.id}>
                <Link
                  to={docHref(h.slug)}
                  className="font-medium text-[var(--cms-accent,#3b5bff)]"
                >
                  {h.title}
                </Link>
                <div className="text-xs text-[var(--cms-muted,#6b7280)]">
                  {h.section} · /{h.slug}
                  {h.framework.length ? ` · ${h.framework.join(', ')}` : ''}
                </div>
                {h.description ? (
                  <div className="mt-0.5 text-sm text-[var(--cms-fg,#353841)]">
                    {h.description}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Page>
  )
}
