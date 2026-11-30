/**
 * The config-driven docs sidebar. Renders the `nav.json` tree the ingest
 * walker computed with the config.json → frontmatter → directory precedence,
 * so the preview shows the corpus's real sections ("Getting Started",
 * "Routing Concepts", …) rather than slug-segment guesses.
 */
import { Link } from '@tanstack/react-router'
import { docHref } from '../lib/links'
import type { NavData } from '../ingest-artifacts.server'

export function DocsSidebar({
  nav,
  currentSlug,
}: {
  nav: NavData | null
  currentSlug: string
}) {
  if (!nav || nav.sections.length === 0) return null
  return (
    <aside className="hidden w-64 shrink-0 py-8 md:block">
      <nav className="sticky top-6 space-y-6 text-sm">
        {nav.sections.map((section) => (
          <div key={section.label}>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--cms-heading,#1c2024)]">
              {section.label}
            </div>
            <ul className="space-y-0.5 border-l border-[var(--cms-border,#e6e8eb)]">
              {section.pages.map((p) => {
                const active = p.slug === currentSlug
                return (
                  <li key={p.slug}>
                    <Link
                      to={docHref(p.slug)}
                      className={`-ml-px block border-l py-1 pl-3 ${
                        active
                          ? 'border-[var(--cms-accent,#3b5bff)] font-medium text-[var(--cms-accent,#3b5bff)]'
                          : 'border-transparent text-[var(--cms-muted,#6b7280)] hover:text-[var(--cms-heading,#1c2024)]'
                      }`}
                    >
                      {p.label || p.title}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  )
}

/** Flatten the nav into reading order, for prev/next. */
export function flattenNav(
  nav: NavData | null,
): Array<{ slug: string; title: string }> {
  if (!nav) return []
  return nav.sections.flatMap((s) =>
    s.pages.map((p) => ({ slug: p.slug, title: p.label || p.title })),
  )
}
