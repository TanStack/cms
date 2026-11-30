/**
 * Clean-URL page catch-all. The `page` collection has `publicPrefix: '/'`, so
 * `createRoutes` mounts this at `/$` in place of the 404: it serves the page
 * whose slug is the path (`/services`, `/about`, …), then falls back to the
 * redirects collection, then a real 404.
 */
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { cmsHead } from '@tanstack/cms-core'
import { get, resolveRedirect } from '@tanstack/cms-api/start'
import type { Block, Doc } from '@tanstack/cms-core'
import { BlocksView } from '@tanstack/cms-ui-react/site'
import { SummitShell, PageTitleBar, renderers } from '../cms.renderers'

export const Route = createFileRoute('/$')({
  loader: async ({ params, location }): Promise<{ doc: Doc }> => {
    const slug = params._splat ?? ''
    const found =
      (await get({
        data: { collection: 'page', locator: slug, populate: false },
      })) ??
      (await get({ data: { collection: 'page', id: slug, populate: false } }))
    if (!found) {
      const match = await resolveRedirect({ data: { path: location.pathname } })
      if (match) throw redirect({ href: match.to, statusCode: match.status })
      throw notFound()
    }
    return { doc: found.doc }
  },
  head: ({ loaderData }) => {
    const data = loaderData as { doc: Doc } | undefined
    return data
      ? cmsHead(data.doc, { collection: 'page', jsonLd: true })
      : {
          meta: [
            { title: 'Not found' },
            { name: 'robots', content: 'noindex, nofollow' },
          ],
        }
  },
  component: PageDocument,
  notFoundComponent: () => (
    <SummitShell>
      <div className="mx-auto max-w-3xl px-6 py-24 text-center">
        <h1
          className="text-3xl font-extrabold"
          style={{ color: 'var(--cms-heading)' }}
        >
          Page not found
        </h1>
        <p className="mt-3 text-[var(--cms-muted)]">
          Try the{' '}
          <a href="/" className="underline">
            home page
          </a>
          .
        </p>
      </div>
    </SummitShell>
  ),
})

function PageDocument() {
  const { doc } = Route.useLoaderData()
  const blocks = (Array.isArray(doc.blocks) ? doc.blocks : []) as Array<Block>
  return (
    <SummitShell>
      <PageTitleBar title={typeof doc.title === 'string' ? doc.title : ''} />
      <BlocksView blocks={blocks} renderers={renderers} className="" />
    </SummitShell>
  )
}
