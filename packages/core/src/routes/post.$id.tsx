/**
 * Public view for a `post` — the flat-body collection most migrated blogs use
 * (EmDash, WordPress, Payload). Unlike a `page` (ordered blocks + on-page
 * agent), a post is a single Markdown `body`, so this route just renders the
 * header (title, author, hero) and the body. Themed via the shared SiteShell.
 */
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Link, createFileRoute } from '@tanstack/react-router'
import { listDocs } from '../server/api'
import { MediaImg } from '../lib/media-img'
import { useCmsAuth } from '../lib/auth'
import { SiteShell } from '../components/site-shell'
import type { NavItem } from '../components/site-shell'
import type { Doc } from '../schema'

export const Route = createFileRoute('/post/$id')({
  loader: async ({ params }) => {
    const store = await listDocs()
    const doc = store.post?.[params.id] ?? null
    return { doc, pages: store.page ?? {} }
  },
  component: PostPage,
})

type Pages = Record<string, Doc>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function pageNav(pages: Pages): Array<NavItem> {
  return Object.entries(pages)
    .filter(([, d]) => d.published && str(d.slug) !== '/')
    .sort(
      (a, b) =>
        (typeof a[1].sidebarOrder === 'number' ? a[1].sidebarOrder : 0) -
        (typeof b[1].sidebarOrder === 'number' ? b[1].sidebarOrder : 0),
    )
    .map(([id, d]) => ({ id, label: str(d.sidebarLabel) || str(d.title) || id }))
}

function PostPage() {
  const { id } = Route.useParams()
  const { doc, pages } = Route.useLoaderData()
  const { isAdmin } = useCmsAuth()
  const nav = pageNav(pages)

  if (!doc) {
    return (
      <SiteShell nav={nav}>
        <p className="text-red-600">No post with id “{id}”.</p>
      </SiteShell>
    )
  }

  const hero = str(doc.hero)
  return (
    <SiteShell nav={nav}>
      <article
        className="mx-auto w-full"
        style={{ maxWidth: 'var(--cms-content-width)' }}
      >
        <div className="mb-4 flex items-center justify-between text-xs text-[var(--cms-muted)]">
          <Link to="/" className="hover:underline">
            ← All posts
          </Link>
          {isAdmin && (
            <Link
              to="/edit/$collection/$id"
              params={{ collection: 'post', id }}
              className="hover:underline"
            >
              Open in admin →
            </Link>
          )}
        </div>

        <h1
          className="text-4xl font-bold leading-tight tracking-tight"
          style={{ color: 'var(--cms-heading)', fontFamily: 'var(--cms-font-heading)' }}
        >
          {str(doc.title)}
          {!doc.published && (
            <span className="ml-2 align-middle text-sm font-medium text-[var(--cms-muted)]">
              · draft
            </span>
          )}
        </h1>

        {str(doc.author) && (
          <p className="mt-3 text-sm uppercase tracking-wide text-[var(--cms-muted)]">
            By {str(doc.author)}
          </p>
        )}

        {str(doc.excerpt) && (
          <p className="mt-4 text-lg text-[var(--cms-muted)]">
            {str(doc.excerpt)}
          </p>
        )}

        {hero && (
          <MediaImg
            src={hero}
            className="mt-8 aspect-[2/1] w-full object-cover"
            style={{ borderRadius: 'var(--cms-radius)' }}
          />
        )}

        <div className="prose-cms mt-8">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {str(doc.body)}
          </ReactMarkdown>
        </div>
      </article>
    </SiteShell>
  )
}
