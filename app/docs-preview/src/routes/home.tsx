/**
 * The corpus landing (replaces the CMS default public index at `/`). Links to
 * the four surfaces and shows what was ingested. Counts are filled in Phase 2.
 */
import { createFileRoute, Link } from '@tanstack/react-router'
import { Page } from '../components/shell'

export const Route = createFileRoute('/')({
  component: Home,
})

const CARDS: Array<{ to: string; title: string; body: string }> = [
  {
    to: '/docs',
    title: 'Browse the docs',
    body: 'The ingested corpus, rendered with its real sidebar nav, cross-links, and code blocks.',
  },
  {
    to: '/search',
    title: 'Search',
    body: 'Faceted + full-text search across every ingested page.',
  },
  {
    to: '/ask',
    title: 'Ask the docs',
    body: 'A read-only AI chat that answers from the corpus and cites the pages it used.',
  },
  {
    to: '/report',
    title: 'Ingest report',
    body: 'Corpus health: broken links, missing assets, and pages the nav model could not place.',
  },
]

function Home() {
  return (
    <Page
      title="Docs Preview"
      intro="A read-only preview of a docs corpus ingested into TanStack CMS. The source tree is never written."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {CARDS.map((card) => (
          <Link
            key={card.to}
            to={card.to}
            className="rounded-lg border border-[var(--cms-border,#e6e8eb)] p-5 transition-colors hover:border-[var(--cms-accent,#3b5bff)]"
          >
            <div className="font-medium text-[var(--cms-heading,#1c2024)]">
              {card.title}
            </div>
            <div className="mt-1 text-sm text-[var(--cms-muted,#6b7280)]">
              {card.body}
            </div>
          </Link>
        ))}
      </div>
    </Page>
  )
}
