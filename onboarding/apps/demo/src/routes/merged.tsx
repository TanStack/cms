import { createFileRoute } from '@tanstack/react-router'
import { getCodeDoc } from '../code-docs.functions'
import { FlowPage } from '../flow-page'
import { mergedDemo } from '../flows'
import { getDemoProviderInfo } from '../onboarding.functions'
import { wizardStepSearch } from '../router-sync'

export const Route = createFileRoute('/merged')({
  validateSearch: wizardStepSearch,
  loader: async () => {
    const [providerInfo, docsHtml] = await Promise.all([
      getDemoProviderInfo(),
      getCodeDoc({ data: 'merged' }),
    ])
    return { providerInfo, docsHtml }
  },
  component: MergedPage,
})

function MergedPage() {
  const { providerInfo, docsHtml } = Route.useLoaderData()
  return (
    <FlowPage
      flow={mergedDemo}
      docsHtml={docsHtml}
      providerInfo={providerInfo}
    />
  )
}
