import { Link, createFileRoute } from '@tanstack/react-router'
import {
  collections,
  documentPath,
  getBlocksField,
  getCollectionRoles,
  getTheme,
} from '@tanstack/cms-core'
import { loadCollectionDocs, loadNavPages, pageHref } from '../lib/public-data'
import { MediaImg } from '../lib/media-img'
import { SiteShell } from '../components/site-shell'
import { DocsLayout } from '../components/docs-nav'
import { InteractivePageContent } from '../components/on-page-editor'
import type { NavItem } from '../components/site-shell'
import type { DocPage } from '../components/docs-nav'
import type { CollectionRoles, Doc } from '@tanstack/cms-core'
import '../app-renderers'

export const Route = createFileRoute('/')({
  loader: async (): Promise<Store> => {
    const { variant } = getTheme()
    if (variant === 'docs') return { page: await loadNavPages() }
    if (variant === 'blog') {
      const [page, post] = await Promise.all([
        loadNavPages(),
        loadCollectionDocs('post', 50),
      ])
      return { page, post }
    }
    const names = Object.values(collections())
      .filter((c) => !c.system)
      .map((c) => c.name)
    const lists = await Promise.all(
      names.map((name) =>
        name === 'page' ? loadNavPages() : loadCollectionDocs(name, 50),
      ),
    )
    return Object.fromEntries(names.map((name, i) => [name, lists[i] ?? {}]))
  },
  component: Home,
})

type Store = Record<string, Record<string, Doc>>

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Card fields of the `post` collection, resolved from its field roles. */
function postCard(doc: Doc) {
  const col = collections().post
  const roles: CollectionRoles = col
    ? getCollectionRoles(col)
    : { title: 'title' }
  const field = (name: string | undefined) => (name ? str(doc[name]) : '')
  return {
    title: field(roles.title),
    image: field(roles.image),
    summary: field(roles.summary),
    byline: field(roles.byline),
  }
}

/** Published `page` docs as sidebar/nav entries. */
function docPages(store: Store): Array<DocPage> {
  return Object.entries(store.page ?? {}).map(([id, d]) => ({
    id,
    title: str(d.title) || id,
    slug: str(d.slug) || `/${id}`,
    sidebarLabel: str(d.sidebarLabel),
    sidebarOrder: typeof d.sidebarOrder === 'number' ? d.sidebarOrder : 0,
    published: Boolean(d.published),
    href: pageHref(id, d),
  }))
}

/** Top-nav items: published pages, minus the docs home (slug `/`). */
function pageNav(store: Store): Array<NavItem> {
  return docPages(store)
    .filter((p) => p.published && p.slug !== '/')
    .sort((a, b) => a.sidebarOrder - b.sidebarOrder)
    .map((p) => ({
      id: p.id,
      label: p.sidebarLabel || p.title,
      href: p.href,
    }))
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
  return (
    <SiteShell>
      <DocsLayout pages={pages} currentId={home?.[0]}>
        {home ? (
          <div className="pb-28">
            <InteractivePageContent key={home[0]} id={home[0]} doc={home[1]} />
          </div>
        ) : (
          <p className="text-[var(--cms-muted)]">
            Welcome. Pick a page from the sidebar to get started.
          </p>
        )}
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
  const card = postCard(doc)
  const hero = card.image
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
          style={{
            color: 'var(--cms-heading)',
            fontFamily: 'var(--cms-font-heading)',
          }}
        >
          {card.title}
        </h2>
        {card.summary && (
          <p className="mt-3 text-[var(--cms-muted)]">{card.summary}</p>
        )}
        <span className="mt-4 text-sm font-medium text-[var(--cms-accent)]">
          Read more →
        </span>
      </div>
    </Link>
  )
}

function PostCard({ id, doc }: { id: string; doc: Doc }) {
  const card = postCard(doc)
  const hero = card.image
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
        style={{
          color: 'var(--cms-heading)',
          fontFamily: 'var(--cms-font-heading)',
        }}
      >
        {card.title}
      </h3>
      {card.summary && (
        <p className="mt-2 line-clamp-2 text-sm text-[var(--cms-muted)]">
          {card.summary}
        </p>
      )}
    </Link>
  )
}

function Meta({ doc }: { doc: Doc }) {
  const { byline } = postCard(doc)
  if (!byline) return null
  return (
    <div className="text-xs uppercase tracking-wide text-[var(--cms-muted)]">
      By {byline}
    </div>
  )
}

/* ------------------------------------------------------------- default --- */

function DefaultHome({ store }: { store: Store }) {
  return (
    <SiteShell nav={pageNav(store)}>
      <div className="space-y-8">
        {Object.values(collections())
          .filter((collection) => !collection.system)
          .map((collection) => {
            const docs = store[collection.name] ?? {}
            const hasBlocks = Boolean(getBlocksField(collection))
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
                    .map(([id, doc]) => (
                      <Row
                        key={id}
                        to={hasBlocks ? '/p/$id' : '/post/$id'}
                        href={
                          collection.publicPrefix === undefined
                            ? null
                            : documentPath(collection, doc, id)
                        }
                        id={id}
                        title={str(doc[collection.titleField])}
                      />
                    ))}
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
  href,
  id,
  title,
}: {
  to: '/p/$id' | '/post/$id'
  /** The collection's locator URL, which the typed routes don't know. */
  href: string | null
  id: string
  title: string
}) {
  const className =
    'flex items-center gap-3 px-4 py-3 hover:bg-[var(--cms-accent-soft)]'
  const label = (
    <>
      <span className="flex-1 font-medium">{title || id}</span>
      <span className="text-[var(--cms-accent)]">→</span>
    </>
  )
  if (href) {
    return (
      <li>
        <a href={href} className={className}>
          {label}
        </a>
      </li>
    )
  }
  return (
    <li>
      <Link to={to} params={{ id }} className={className}>
        {label}
      </Link>
    </li>
  )
}
