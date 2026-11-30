import { createFileRoute } from '@tanstack/react-router'
import { list } from '@tanstack/cms-api/start'
import type { Doc } from '@tanstack/cms-core'
import { SummitShell } from '../cms.renderers'

const str = (d: Doc, k: string) =>
  typeof d[k] === 'string' ? (d[k] as string) : ''

export const Route = createFileRoute('/blog')({
  loader: async (): Promise<{ posts: Array<{ id: string; doc: Doc }> }> => {
    const { items } = await list({
      data: { collection: 'post', limit: 100, populate: false },
    })
    return { posts: items.filter((i) => i.doc.published !== false) }
  },
  head: () => ({
    meta: [
      { title: 'Blog — Summit Home Services' },
      {
        name: 'description',
        content:
          'HVAC and plumbing tips from the Summit Home Services team on the Colorado Front Range.',
      },
    ],
  }),
  component: Blog,
})

function Blog() {
  const { posts } = Route.useLoaderData()
  return (
    <SummitShell>
      <section style={{ background: 'var(--cms-heading)' }}>
        <div className="mx-auto max-w-4xl px-6 py-20 text-center">
          <h1 className="text-4xl font-extrabold text-white sm:text-5xl">
            From the Summit blog
          </h1>
          <p className="mt-4 text-lg text-[#cdd9e5]">
            Practical heating, cooling, and plumbing advice from our
            technicians.
          </p>
        </div>
      </section>
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {posts.map(({ id, doc }) => (
            <a
              key={id}
              href={`/blog/${str(doc, 'slug') || id}`}
              className="flex flex-col rounded-xl border border-[var(--cms-border)] bg-white p-7 transition hover:shadow-md"
            >
              <h2
                className="text-xl font-bold"
                style={{ color: 'var(--cms-heading)' }}
              >
                {str(doc, 'title')}
              </h2>
              <p className="mt-3 flex-1 text-[var(--cms-muted)]">
                {str(doc, 'excerpt')}
              </p>
              <span
                className="mt-4 font-semibold"
                style={{ color: 'var(--cms-accent)' }}
              >
                Read more →
              </span>
            </a>
          ))}
        </div>
      </div>
    </SummitShell>
  )
}
