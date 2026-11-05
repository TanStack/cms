import { createFileRoute } from '@tanstack/react-router'
import { getCodeDoc } from '../code-docs.functions'
import { FlowPage } from '../flow-page'
import { productSetup } from '../flows'
import { getDemoProviderInfo } from '../onboarding.functions'
import { wizardStepSearch } from '../router-sync'

export const Route = createFileRoute('/product')({
  validateSearch: wizardStepSearch,
  loader: async () => {
    const [providerInfo, docsHtml] = await Promise.all([
      getDemoProviderInfo(),
      getCodeDoc({ data: 'product' }),
    ])
    return { providerInfo, docsHtml }
  },
  component: ProductPage,
})

function ProductPage() {
  const { providerInfo, docsHtml } = Route.useLoaderData()
  return (
    <FlowPage
      flow={productSetup}
      docsHtml={docsHtml}
      providerInfo={providerInfo}
    />
  )
}
