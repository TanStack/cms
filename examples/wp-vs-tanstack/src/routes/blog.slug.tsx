import { createFileRoute, notFound } from '@tanstack/react-router'
import { cmsHead } from '@tanstack/cms-core'
import { get } from '@tanstack/cms-api/start'
import type { Doc } from '@tanstack/cms-core'
import { Markdown } from '@tanstack/cms-ui-react'
import { SummitShell } from '../cms.renderers'

const str = (d: Doc, k: string) =>
  typeof d[k] === 'string' ? (d[k] as string) : ''

export const Route = createFileRoute('/blog/$slug')({
  loader: async ({ params }): Promise<{ doc: Doc }> => {
    const found =
      (await get({
        data: { collection: 'post', locator: params.slug, populate: false },
      })) ??
      (await get({
        data: { collection: 'post', id: params.slug, populate: false },
      }))
    if (!found) throw notFound()
    return { doc: found.doc }
  },
  head: ({ loaderData }) => {
    const data = loaderData as { doc: Doc } | undefined
    return data
      ? cmsHead(data.doc, { collection: 'post', jsonLd: true })
      : { meta: [{ title: 'Post' }] }
  },
  component: Post,
  notFoundComponent: () => (
    <SummitShell>
      <div className="mx-auto max-w-3xl px-6 py-24 text-center">
        <h1
          className="text-3xl font-extrabold"
          style={{ color: 'var(--cms-heading)' }}
        >
          Post not found
        </h1>
        <p className="mt-3 text-[var(--cms-muted)]">
          Back to the{' '}
          <a href="/blog" className="underline">
            blog
          </a>
          .
        </p>
      </div>
    </SummitShell>
  ),
})

function Post() {
  const { doc } = Route.useLoaderData()
  return (
    <SummitShell>
      <article className="mx-auto max-w-3xl px-6 py-16">
        <a
          href="/blog"
          className="text-sm font-semibold"
          style={{ color: 'var(--cms-accent)' }}
        >
          ← All posts
        </a>
        <h1
          className="mt-4 text-4xl font-extrabold leading-tight"
          style={{ color: 'var(--cms-heading)' }}
        >
          {str(doc, 'title')}
        </h1>
        {str(doc, 'excerpt') && (
          <p className="mt-4 text-xl text-[var(--cms-muted)]">
            {str(doc, 'excerpt')}
          </p>
        )}
        <div className="summit-prose mt-8">
          <Markdown>{str(doc, 'body')}</Markdown>
        </div>
      </article>
    </SummitShell>
  )
}
