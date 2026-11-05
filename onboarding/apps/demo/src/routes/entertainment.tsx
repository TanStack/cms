import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { getCodeDoc } from '../code-docs.functions'
import { SplitShell } from '../demo-shell'
import { EntertainmentWizard } from '../entertainment-wizard'
import { PROVIDER_LABELS } from '../flow-page'
import { getDemoProviderInfo } from '../onboarding.functions'
import { wizardStepSearch } from '../router-sync'
import { tmdbGenresQuery } from '../tmdb-queries'

export const Route = createFileRoute('/entertainment')({
  validateSearch: wizardStepSearch,
  loader: async ({ context }) => {
    // Genres are prefetched into the query cache (SSR-dehydrated by the
    // router/query integration), so the genre picker renders instantly.
    const [providerInfo, docsHtml] = await Promise.all([
      getDemoProviderInfo(),
      getCodeDoc({ data: 'entertainment' }),
      context.queryClient.ensureQueryData(tmdbGenresQuery),
    ])
    return { providerInfo, docsHtml }
  },
  component: EntertainmentPage,
})

function EntertainmentPage() {
  const { providerInfo, docsHtml } = Route.useLoaderData()
  const [status, setStatus] = useState('Ready.')

  return (
    <SplitShell status={status} docsHtml={docsHtml}>
      <EntertainmentWizard onStatus={setStatus} />
      <p className="provider-badge" data-provider={providerInfo.kind}>
        Chat model: {PROVIDER_LABELS[providerInfo.kind]}
        {'model' in providerInfo ? ` · ${providerInfo.model}` : ''}
      </p>
    </SplitShell>
  )
}
