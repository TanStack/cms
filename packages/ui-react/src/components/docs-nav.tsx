/**
 * The docs-variant layout: a left sidebar nav tree + the article column. The
 * tree is derived from the `page` collection — grouped by the first slug
 * segment (e.g. `/start/…` → "Start here"), ordered by each page's
 * `sidebarOrder`, labelled by `sidebarLabel` (falling back to the title). This
 * is how a migrated Starlight site keeps its sidebar without any Starlight.
 */

import { buildDocsSidebarTree } from '@tanstack/cms-core'
import type { DocPage } from '@tanstack/cms-core'

export type { DocPage }

export function DocsLayout({
  pages,
  currentId,
  children,
}: {
  pages: Array<DocPage>
  currentId?: string
  children: React.ReactNode
}) {
  const tree = buildDocsSidebarTree(pages)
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
                        href={p.href ?? `/p/${p.id}`}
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
