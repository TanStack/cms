'use client'

import { useMemo, useState } from 'react'
import { OnboardingWizard } from '@tanstack/onboarding-react'
import type { OnboardingFlowDef } from '@tanstack/onboarding-core'
import { DemoShell } from './demo-shell'
import { createDemoProvider } from './provider'
import './register-controls'

const AUTH_SEED = {
  auth: {
    email: 'jack@example.com',
    givenName: 'Jack',
    familyName: 'Herrington',
  },
}

export function FlowPage({ flow }: { flow: OnboardingFlowDef }) {
  const [status, setStatus] = useState('Ready.')
  const provider = useMemo(() => createDemoProvider(), [])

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
    </DemoShell>
  )
}
