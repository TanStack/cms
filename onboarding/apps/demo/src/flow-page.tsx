'use client'

import { useMemo, useState } from 'react'
import { createRemoteOnboardingProvider } from '@tanstack/onboarding-ai'
import { OnboardingWizard } from '@tanstack/onboarding-react'
import type { OnboardingFlowDef } from '@tanstack/onboarding-core'
import { DemoShell } from './demo-shell'
import { generateOnboardingTurn } from './onboarding.functions'
import type { DemoProviderInfo } from './onboarding.functions'
import './register-controls'

const AUTH_SEED = {
  auth: {
    email: 'jack@example.com',
    givenName: 'Jack',
    familyName: 'Herrington',
  },
}

const PROVIDER_LABELS = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  scripted: 'Scripted (no API key)',
} as const

export function FlowPage({
  flow,
  providerInfo,
}: {
  flow: OnboardingFlowDef
  providerInfo?: DemoProviderInfo
}) {
  const [status, setStatus] = useState('Ready.')
  const provider = useMemo(
    () =>
      createRemoteOnboardingProvider({
        call: (data, { signal }) => generateOnboardingTurn({ data, signal }),
      }),
    [],
  )

  return (
    <DemoShell status={status}>
      <OnboardingWizard
        key={flow.id}
        flow={flow}
        provider={provider}
        options={{
          seedContext: AUTH_SEED,
          submits: {
            'demo.createAccount': async (values) => {
              setStatus(`Created account for ${String(values.email)}`)
            },
          },
          onComplete: async (values) => {
            setStatus(`Completed ${flow.id}: ${JSON.stringify(values)}`)
          },
        }}
        renderComplete={(machine) => (
          <div className="done">
            <h2>Flow complete</h2>
            <pre>{JSON.stringify(machine.values, null, 2)}</pre>
            <button type="button" onClick={() => machine.reset()}>
              Reset flow
            </button>
          </div>
        )}
      />
      {providerInfo ? (
        <p className="provider-badge" data-provider={providerInfo.kind}>
          Chat model: {PROVIDER_LABELS[providerInfo.kind]}
          {'model' in providerInfo ? ` · ${providerInfo.model}` : ''}
        </p>
      ) : null}
    </DemoShell>
  )
}
