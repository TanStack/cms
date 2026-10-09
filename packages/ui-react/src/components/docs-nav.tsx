/**
 * The docs-variant layout: a left sidebar nav tree + the article column. The
 * tree is derived from the `page` collection — grouped by the first slug
 * segment (e.g. `/start/…` → "Start here"), ordered by each page's
 * `sidebarOrder`, labelled by `sidebarLabel` (falling back to the title). This
 * is how a migrated Starlight site keeps its sidebar without any Starlight.
 */

export interface DocPage {
  id: string
  title: string
  slug: string
  sidebarLabel: string
  sidebarOrder: number
  published: boolean
}

const GROUP_LABELS: Record<string, string> = {
  start: 'Start here',
}

/** Preferred display order for well-known group segments; others follow. */
const GROUP_ORDER = ['start', 'guides', 'guide', 'reference', 'api']
function groupRank(key: string): number {
  const i = GROUP_ORDER.indexOf(key)
  return i === -1 ? GROUP_ORDER.length : i
}

function groupLabel(segment: string): string {
  if (GROUP_LABELS[segment]) return GROUP_LABELS[segment]
  return segment.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Build the grouped, ordered sidebar tree, excluding the home page (slug `/`). */
function buildTree(pages: Array<DocPage>) {
  const groups = new Map<string, Array<DocPage>>()
  for (const p of pages) {
    const segments = p.slug.replace(/^\/|\/$/g, '').split('/')
    if (segments[0] === '') continue // the home page (slug `/`)
    const key = segments.length > 1 ? segments[0] : ''
    const list = groups.get(key) ?? []
    list.push(p)
    groups.set(key, list)
  }
  return [...groups.entries()]
    .map(([key, list]) => ({
      key,
      label: key ? groupLabel(key) : '',
      pages: list.sort(
        (a, b) =>
          a.sidebarOrder - b.sidebarOrder || a.title.localeCompare(b.title),
      ),
    }))
    .sort(
      (a, b) =>
        groupRank(a.key) - groupRank(b.key) || a.key.localeCompare(b.key),
    )
}

export function DocsLayout({
  pages,
  currentId,
  children,
}: {
  pages: Array<DocPage>
  currentId?: string
  children: React.ReactNode
}) {
  const tree = buildTree(pages)
  return (
    <div
      className="mx-auto flex w-full gap-10 px-6"
      style={{ maxWidth: 'var(--cms-page-width)' }}
    >
      <aside className="hidden w-60 shrink-0 py-10 md:block">
        <nav className="sticky top-6 space-y-6 text-sm">
          {tree.map((group) => (
            <div key={group.key || '_'}>
              {group.label && (
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--cms-muted)]">
                  {group.label}
                </div>
              )}
              <ul className="space-y-0.5 border-l border-[var(--cms-border)]">
                {group.pages.map((p) => {
                  const active = p.id === currentId
                  return (
                    <li key={p.id}>
                      {/* Plain anchor: this chrome is shared by apps that may not
                          mount the public routes, where a typed Link would not compile. */}
                      <a
                        href={`/p/${p.id}`}
                        className={`-ml-px block border-l px-3 py-1 ${
                          active
                            ? 'border-[var(--cms-accent)] font-medium text-[var(--cms-accent)]'
                            : 'border-transparent text-[var(--cms-fg)] hover:border-[var(--cms-border)] hover:text-[var(--cms-accent)]'
                        }`}
                      >
                        {p.sidebarLabel || p.title}
                        {!p.published && (
                          <span className="ml-1 text-[var(--cms-muted)]">
                            ·draft
                          </span>
                        )}
                      </a>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <div
        className="min-w-0 flex-1 py-10"
        style={{ maxWidth: 'var(--cms-content-width)' }}
      >
        {children}
      </div>
    </div>
  )
}
