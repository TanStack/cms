import { useEffect, useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import {
  adminPath,
  canAccessCollection,
  collections,
  contentLocales,
  hasPermission,
} from '@tanstack/cms-core'
import { listDocumentSummaries } from '@tanstack/cms-api/start'
import {
  AdminShell,
  CollectionSection,
  columnFields,
  defaultSort,
} from '../primitives'
import type { ContentSearch, StatusFilter } from '../primitives'
import { adminT } from '../lib/i18n'
import { routeSession, useCmsAuth } from '../lib/auth'
import '../app-renderers'

const PAGE_SIZE = 25
const OVERVIEW_SIZE = 8
const STATUSES: Array<StatusFilter> = [
  'all',
  'published',
  'draft',
  'scheduled',
  'trash',
]

export const Route = createFileRoute('/content')({
  validateSearch: (search: Record<string, unknown>): ContentSearch => ({
    collection:
      typeof search.collection === 'string' ? search.collection : undefined,
    q: typeof search.q === 'string' && search.q ? search.q : undefined,
    status: STATUSES.includes(search.status as StatusFilter)
      ? (search.status as StatusFilter)
      : undefined,
    locale:
      typeof search.locale === 'string' && search.locale
        ? search.locale
        : undefined,
    assignedToMe: search.assignedToMe === true ? true : undefined,
    page:
      typeof search.page === 'number' && search.page > 1
        ? Math.floor(search.page)
        : undefined,
    sort:
      typeof search.sort === 'string' && /^[A-Za-z_][\w]*$/.test(search.sort)
        ? search.sort
        : undefined,
    dir: search.dir === 'asc' || search.dir === 'desc' ? search.dir : undefined,
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps, context }) => {
    const session = routeSession(context)
    const pageSize = deps.collection ? PAGE_SIZE : OVERVIEW_SIZE
    const page = deps.collection ? (deps.page ?? 1) : 1
    if (!hasPermission(session, 'content.read')) {
      return { sections: [], page, pageSize }
    }
    const all = Object.values(collections()).filter(
      (c) => !c.system && canAccessCollection(session, c, 'read'),
    )
    const focused = deps.collection
      ? all.filter((c) => c.name === deps.collection)
      : all
    const sections = await Promise.all(
      focused.map(async (c) => {
        const sort =
          deps.collection && deps.sort
            ? { field: deps.sort, dir: deps.dir ?? 'asc' }
            : defaultSort(c.name)
        const result = await listDocumentSummaries({
          data: {
            collection: c.name,
            search: deps.q,
            status: deps.status ?? 'all',
            locale: deps.locale,
            ...(deps.assignedToMe ? { assignedTo: 'me' } : {}),
            sort,
            columns: columnFields(c.name, session).map((f) => f.name),
            limit: pageSize,
            offset: (page - 1) * pageSize,
          },
        })
        return { collection: c.name, sort, ...result }
      }),
    )
    return { sections, page, pageSize }
  },
  component: Content,
})

function Content() {
  const { sections, page, pageSize } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const [query, setQuery] = useState(search.q ?? '')

  useEffect(() => setQuery(search.q ?? ''), [search.q])

  // Debounce search typing into the URL (which re-runs the loader).
  useEffect(() => {
    if ((search.q ?? '') === query) return
    const t = setTimeout(() => {
      void navigate({
        search: (prev) => ({ ...prev, q: query || undefined, page: undefined }),
        replace: true,
      })
    }, 250)
    return () => clearTimeout(t)
  }, [query, search.q, navigate])

  const session = useCmsAuth()
  const i18n = contentLocales()
  const all = Object.values(collections()).filter(
    (c) => !c.system && canAccessCollection(session, c, 'read'),
  )

  return (
    <AdminShell>
      <div className="space-y-6">
        <nav
          aria-label={adminT('content.collections')}
          className="flex flex-wrap items-center gap-1 border-b border-neutral-200 pb-2"
        >
          <Link
            to={adminPath('/content')}
            search={(prev) => ({
              ...prev,
              collection: undefined,
              page: undefined,
              sort: undefined,
              dir: undefined,
            })}
            activeOptions={{ explicitUndefined: true }}
            className={tabClass(!search.collection)}
          >
            {adminT('content.allCollections')}
          </Link>
          {all.map((c) => (
            <Link
              key={c.name}
              to={adminPath('/content')}
              search={(prev) => ({
                ...prev,
                collection: c.name,
                page: undefined,
                sort: undefined,
                dir: undefined,
              })}
              activeOptions={{ explicitUndefined: true }}
              className={tabClass(search.collection === c.name)}
            >
              {c.label}
            </Link>
          ))}
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--cms-admin-border)] bg-[var(--cms-admin-surface)] p-3">
          <label className="relative min-w-[14rem] flex-1">
            <span className="sr-only">{adminT('content.search')}</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={adminT('content.searchPlaceholder')}
              className="w-full rounded-md border border-[var(--cms-admin-border-strong)] bg-[var(--cms-admin-surface)] px-3 py-1.5 text-sm text-[var(--cms-admin-fg)] outline-none focus:border-[var(--cms-admin-ring)]"
            />
          </label>
          <div
            role="radiogroup"
            aria-label={adminT('content.statusFilter')}
            className="flex items-center gap-1 rounded-md bg-[var(--cms-admin-surface-2)] p-1"
          >
            {STATUSES.map((s) => {
              const active = (search.status ?? 'all') === s
              return (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() =>
                    void navigate({
                      search: (prev) => ({
                        ...prev,
                        status: s === 'all' ? undefined : s,
                        page: undefined,
                      }),
                    })
                  }
                  className={
                    active
                      ? 'rounded bg-[var(--cms-admin-surface)] px-2.5 py-1 text-xs font-medium capitalize text-[var(--cms-admin-fg-strong)] shadow-2xs'
                      : 'rounded px-2.5 py-1 text-xs font-medium capitalize text-[var(--cms-admin-muted)] hover:text-[var(--cms-admin-fg-strong)]'
                  }
                >
                  {adminT(`content.status.${s}`)}
                </button>
              )
            })}
          </div>
          {i18n && (
            <label className="flex items-center gap-1.5 text-xs text-[var(--cms-admin-muted)]">
              <span>{adminT('content.localeFilter')}</span>
              <select
                value={search.locale ?? ''}
                onChange={(e) =>
                  void navigate({
                    search: (prev) => ({
                      ...prev,
                      locale: e.target.value || undefined,
                      page: undefined,
                    }),
                  })
                }
                className="rounded-md border border-[var(--cms-admin-border-strong)] bg-[var(--cms-admin-surface)] px-2 py-1 text-xs text-[var(--cms-admin-fg)]"
              >
                <option value="">{adminT('content.allLocales')}</option>
                {i18n.locales.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label ?? l.code}
                  </option>
                ))}
              </select>
            </label>
          )}
          {session.user && (
            <label className="flex items-center gap-1.5 text-xs text-[var(--cms-admin-muted)]">
              <input
                type="checkbox"
                checked={Boolean(search.assignedToMe)}
                onChange={(e) =>
                  void navigate({
                    search: (prev) => ({
                      ...prev,
                      assignedToMe: e.target.checked ? true : undefined,
                      page: undefined,
                    }),
                  })
                }
              />
              <span>{adminT('content.assignedToMe')}</span>
            </label>
          )}
        </div>

        {sections.map((section) => {
          if (!collections()[section.collection]) return null
          return (
            <CollectionSection
              key={section.collection}
              collection={section.collection}
              items={section.items}
              total={section.total}
              focused={Boolean(search.collection)}
              page={page}
              pageSize={pageSize}
              sort={section.sort}
              status={search.status ?? 'all'}
            />
          )
        })}
      </div>
    </AdminShell>
  )
}

function tabClass(active: boolean): string {
  return active
    ? 'rounded-md bg-[var(--cms-admin-active-bg)] px-3 py-1.5 text-xs font-medium text-[var(--cms-admin-active-fg)]'
    : 'rounded-md px-3 py-1.5 text-xs font-medium text-[var(--cms-admin-muted)] hover:bg-[var(--cms-admin-hover)]'
}
