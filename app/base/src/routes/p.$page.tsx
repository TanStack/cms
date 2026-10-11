import { createFileRoute, notFound } from '@tanstack/react-router'
import { callOp, getInterfaceMetadata } from '@tanstack/cms-api/start'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { BaseLayout } from '../ui'
import { InterfaceView } from '@tanstack/cms-ui-react'

export const Route = createFileRoute('/p/$page')({
  loader: async ({ params }) => {
    try {
      if (
        await getInterfaceMetadata({ data: { id: params.page, kind: 'page' } })
      )
        return { interfaceId: params.page }
      return (await callOp({
        data: { name: 'baseReadPage', input: { id: params.page } },
      })) as Record<string, unknown>
    } catch (e) {
      if (e instanceof Error && /not found/i.test(e.message)) throw notFound()
      throw e
    }
  },
  component: Page,
})
function Page() {
  const page = Route.useLoaderData()
  if ('interfaceId' in page)
    return (
      <BaseLayout>
        <InterfaceView id={String(page.interfaceId)} kind="page" />
      </BaseLayout>
    )
  return (
    <BaseLayout>
      <h1>{String(page.title)}</h1>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {String(page.body)}
      </ReactMarkdown>
    </BaseLayout>
  )
}
