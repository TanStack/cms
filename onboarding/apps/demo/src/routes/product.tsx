import { createFileRoute } from '@tanstack/react-router'
import { FlowPage } from '../flow-page'
import { productSetup } from '../flows'
import { getDemoProviderInfo } from '../onboarding.functions'

export const Route = createFileRoute('/product')({
  loader: () => getDemoProviderInfo(),
  component: ProductPage,
})

function ProductPage() {
  const providerInfo = Route.useLoaderData()
  return <FlowPage flow={productSetup} providerInfo={providerInfo} />
}
