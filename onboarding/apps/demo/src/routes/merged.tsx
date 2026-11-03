import { createFileRoute } from '@tanstack/react-router'
import { FlowPage } from '../flow-page'
import { mergedDemo } from '../flows'
import { getDemoProviderInfo } from '../onboarding.functions'

export const Route = createFileRoute('/merged')({
  loader: () => getDemoProviderInfo(),
  component: MergedPage,
})

function MergedPage() {
  const providerInfo = Route.useLoaderData()
  return <FlowPage flow={mergedDemo} providerInfo={providerInfo} />
}
