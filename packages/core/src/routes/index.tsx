import { Link, createFileRoute } from '@tanstack/react-router'
import { collections } from '../schema'
import { listDocs } from '../server/api'
import { getTheme } from '../lib/theme'
import { MediaImg } from '../lib/media-img'
import { SiteShell } from '../components/site-shell'
import { DocsLayout } from '../components/docs-nav'
import { BlockView } from '../components/blocks-view'
import type { NavItem } from '../components/site-shell'
import type { DocPage } from '../components/docs-nav'
import type { Block, Doc } from '../schema'

export const Route = createFileRoute('/')({
  loader: () => listDocs(),
  component: Home,
})

type Store = Record<string, Record<string, Doc>>

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Published `page` docs as sidebar/nav entries. */
function docPages(store: Store): Array<DocPage> {
  return Object.entries(store.page ?? {}).map(([id, d]) => ({
    id,
    title: str(d.title) || id,
    slug: str(d.slug) || `/${id}`,
    sidebarLabel: str(d.sidebarLabel),
    sidebarOrder: typeof d.sidebarOrder === 'number' ? d.sidebarOrder : 0,
    published: Boolean(d.published),
  }))
}

/** Top-nav items: published pages, minus the docs home (slug `/`). */
function pageNav(store: Store): Array<NavItem> {
  return docPages(store)
    .filter((p) => p.published && p.slug !== '/')
    .sort((a, b) => a.sidebarOrder - b.sidebarOrder)
    .map((p) => ({ id: p.id, label: p.sidebarLabel || p.title }))
}

function Home() {
  const store = Route.useLoaderData() as Store
  const { variant } = getTheme()
  if (variant === 'docs') return <DocsHome store={store} />
  if (variant === 'blog') return <BlogHome store={store} />
  return <DefaultHome store={store} />
}

/* ---------------------------------------------------------------- docs --- */

function DocsHome({ store }: { store: Store }) {
  const pages = docPages(store)
  const home = Object.entries(store.page ?? {}).find(
    ([, d]) => str(d.slug) === '/',
  )
  const blocks = Array.isArray(home?.[1].blocks)
    ? (home![1].blocks as Array<Block>)
    : []
  return (
    <SiteShell>
      <DocsLayout pages={pages}>
        {str(home?.[1].title) && (
          <h1
            className="mb-6 text-4xl font-bold tracking-tight"
            style={{ color: 'var(--cms-heading)' }}
          >
            {str(home?.[1].title)}
          </h1>
        )}
        <article className="space-y-6">
          {blocks.map((block, i) => (
            <BlockView key={i} block={block} />
          ))}
          {blocks.length === 0 && (
            <p className="text-[var(--cms-muted)]">
              Welcome. Pick a page from the sidebar to get started.
            </p>
          )}
        </article>
      </DocsLayout>
    </SiteShell>
  )
}

/* ---------------------------------------------------------------- blog --- */

function BlogHome({ store }: { store: Store }) {
  const posts = Object.entries(store.post ?? {}).filter(([, d]) => d.published)
  const [featured, ...rest] = posts
  const { tagline } = getTheme()
  return (
    <SiteShell nav={pageNav(store)}>
      {tagline && (
        <p className="mb-8 text-lg text-[var(--cms-muted)]">{tagline}</p>
      )}
      {posts.length === 0 && (
        <p className="text-[var(--cms-muted)]">No posts yet.</p>
      )}
      {featured && <FeaturedCard id={featured[0]} doc={featured[1]} />}
      {rest.length > 0 && (
        <div className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {rest.map(([id, doc]) => (
            <PostCard key={id} id={id} doc={doc} />
          ))}
        </div>
      )}
    </SiteShell>
  )
}

function FeaturedCard({ id, doc }: { id: string; doc: Doc }) {
  const hero = str(doc.hero)
  return (
    <Link
      to="/post/$id"
      params={{ id }}
      className="group grid gap-6 overflow-hidden md:grid-cols-2"
    >
      {hero && (
        <div
          className="overflow-hidden"
          style={{ borderRadius: 'var(--cms-radius)' }}
        >
          <MediaImg
            src={hero}
            className="aspect-[16/10] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </div>
      )}
      <div className={hero ? 'flex flex-col justify-center' : 'md:col-span-2'}>
        <Meta doc={doc} />
        <h2
          className="mt-2 text-3xl font-bold leading-tight tracking-tight group-hover:text-[var(--cms-accent)]"
          style={{ color: 'var(--cms-heading)', fontFamily: 'var(--cms-font-heading)' }}
        >
          {str(doc.title)}
        </h2>
        {str(doc.excerpt) && (
          <p className="mt-3 text-[var(--cms-muted)]">{str(doc.excerpt)}</p>
        )}
        <span className="mt-4 text-sm font-medium text-[var(--cms-accent)]">
          Read more →
        </span>
      </div>
    </Link>
  )
}

function PostCard({ id, doc }: { id: string; doc: Doc }) {
  const hero = str(doc.hero)
  return (
    <Link to="/post/$id" params={{ id }} className="group flex flex-col">
      {hero ? (
        <div
          className="mb-3 overflow-hidden"
          style={{ borderRadius: 'var(--cms-radius)' }}
        >
          <MediaImg
            src={hero}
            className="aspect-[16/10] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </div>
      ) : (
        <div
          className="mb-3 aspect-[16/10] w-full bg-[var(--cms-accent-soft)]"
          style={{ borderRadius: 'var(--cms-radius)' }}
        />
      )}
      <Meta doc={doc} />
      <h3
        className="mt-1 text-xl font-semibold leading-snug group-hover:text-[var(--cms-accent)]"
        style={{ color: 'var(--cms-heading)', fontFamily: 'var(--cms-font-heading)' }}
      >
        {str(doc.title)}
      </h3>
      {str(doc.excerpt) && (
        <p className="mt-2 line-clamp-2 text-sm text-[var(--cms-muted)]">
          {str(doc.excerpt)}
        </p>
      )}
    </Link>
  )
}

function Meta({ doc }: { doc: Doc }) {
  if (!str(doc.author)) return null
  return (
    <div className="text-xs uppercase tracking-wide text-[var(--cms-muted)]">
      By {str(doc.author)}
    </div>
  )
}

/* ------------------------------------------------------------- default --- */

function DefaultHome({ store }: { store: Store }) {
  return (
    <SiteShell nav={pageNav(store)}>
      <div className="space-y-8">
        {Object.values(collections()).map((collection) => {
          const docs = store[collection.name] ?? {}
          const isPage = collection.name === 'page'
          return (
            <section key={collection.name}>
              <h2
                className="mb-3 text-lg font-semibold"
                style={{ color: 'var(--cms-heading)' }}
              >
                {collection.label}
              </h2>
              <ul
                className="divide-y border bg-[var(--cms-surface)]"
                style={{
                  borderColor: 'var(--cms-border)',
                  borderRadius: 'var(--cms-radius)',
                }}
              >
                {Object.entries(docs)
                  .filter(([, d]) => d.published)
                  .map(([id, doc]) =>
                    isPage ? (
                      <Row key={id} to="/p/$id" id={id} doc={doc} />
                    ) : (
                      <Row key={id} to="/post/$id" id={id} doc={doc} />
                    ),
                  )}
                {Object.keys(docs).length === 0 && (
                  <li className="px-4 py-3 text-sm text-[var(--cms-muted)]">
                    No documents yet.
                  </li>
                )}
              </ul>
            </section>
          )
        })}
      </div>
    </SiteShell>
  )
}

function Row({
  to,
  id,
  doc,
}: {
  to: '/p/$id' | '/post/$id'
  id: string
  doc: Doc
}) {
  return (
    <li>
      <Link
        to={to}
        params={{ id }}
        className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--cms-accent-soft)]"
      >
        <span className="flex-1 font-medium">{str(doc.title) || id}</span>
        <span className="text-[var(--cms-accent)]">→</span>
      </Link>
    </li>
  )
}
