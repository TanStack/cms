import { createFileRoute, notFound } from '@tanstack/react-router'
import { callOp } from '@tanstack/cms-api/start'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { BaseLayout } from '../ui'

export const Route = createFileRoute('/p/$page')({
  loader: async ({ params }) => {
    try {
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
  return (
    <BaseLayout>
      <h1>{String(page.title)}</h1>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {String(page.body)}
      </ReactMarkdown>
    </BaseLayout>
  )
}
