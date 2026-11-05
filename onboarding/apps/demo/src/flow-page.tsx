import { useState } from 'react'
import type { OnboardingFlowDef } from '@tanstack/onboarding-core'
import { SplitShell } from './demo-shell'
import { DemoWizard } from './demo-wizard'
import type { DemoProviderInfo } from './onboarding.functions'

export const PROVIDER_LABELS = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  scripted: 'Scripted (no API key)',
} as const

export function FlowPage({
  flow,
  docsHtml,
  providerInfo,
}: {
  flow: OnboardingFlowDef
  docsHtml: string
  providerInfo?: DemoProviderInfo
}) {
  const [status, setStatus] = useState('Ready.')

  return (
    <SplitShell status={status} docsHtml={docsHtml}>
      <DemoWizard flow={flow} onStatus={setStatus} />
      {providerInfo ? (
        <p className="provider-badge" data-provider={providerInfo.kind}>
          Chat model: {PROVIDER_LABELS[providerInfo.kind]}
          {'model' in providerInfo ? ` · ${providerInfo.model}` : ''}
        </p>
      ) : null}
    </SplitShell>
  )
}
