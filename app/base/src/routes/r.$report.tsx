import { createFileRoute, notFound } from '@tanstack/react-router'
import { callOp, getInterfaceMetadata } from '@tanstack/cms-api/start'
import { BaseLayout, ReportView } from '../ui'
import { InterfaceView } from '@tanstack/cms-ui-react'
import type { TrendsResult } from '../trends'

export const Route = createFileRoute('/r/$report')({
  loader: async ({ params }) => {
    try {
      if (
        await getInterfaceMetadata({
          data: { id: params.report, kind: 'report' },
        })
      )
        return { interfaceId: params.report }
      return (await callOp({
        data: { name: 'baseReadReport', input: { id: params.report } },
      })) as {
        title: string
        generatedAt: string
        result: TrendsResult
        query: unknown
      }
    } catch (e) {
      if (e instanceof Error && /not found|not published/i.test(e.message))
        throw notFound()
      throw e
    }
  },
  component: Report,
})
function Report() {
  const report = Route.useLoaderData()
  if ('interfaceId' in report)
    return (
      <BaseLayout>
        <InterfaceView id={String(report.interfaceId)} kind="report" />
      </BaseLayout>
    )
  return (
    <BaseLayout>
      <h1>{report.title}</h1>
      <p className="muted">Saved snapshot · {report.generatedAt}</p>
      <ReportView result={report.result} />
      <details>
        <summary>Show report definition</summary>
        <pre>{JSON.stringify(report.query, null, 2)}</pre>
      </details>
      <a href="/agent">Run a new report</a>
    </BaseLayout>
  )
}
