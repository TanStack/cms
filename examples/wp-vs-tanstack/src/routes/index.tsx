import { createFileRoute, notFound } from '@tanstack/react-router'
import { cmsHead } from '@tanstack/cms-core'
import { get } from '@tanstack/cms-api/start'
import type { Block, Doc } from '@tanstack/cms-core'
import { BlocksView } from '@tanstack/cms-ui-react/site'
import { SummitShell, PageTitleBar, renderers } from '../cms.renderers'

export const Route = createFileRoute('/')({
  loader: async (): Promise<{ doc: Doc }> => {
    const found = await get({
      data: { collection: 'page', id: 'home', populate: false },
    })
    if (!found) throw notFound()
    return { doc: found.doc }
  },
  head: ({ loaderData }) => {
    const data = loaderData as { doc: Doc } | undefined
    return data
      ? cmsHead(data.doc, { collection: 'page', jsonLd: true })
      : { meta: [{ title: 'Summit Home Services' }] }
  },
  component: Home,
})

function Home() {
  const { doc } = Route.useLoaderData()
  const blocks = (Array.isArray(doc.blocks) ? doc.blocks : []) as Array<Block>
  return (
    <SummitShell>
      <PageTitleBar title={typeof doc.title === 'string' ? doc.title : ''} />
      <BlocksView blocks={blocks} renderers={renderers} className="" />
    </SummitShell>
  )
}
