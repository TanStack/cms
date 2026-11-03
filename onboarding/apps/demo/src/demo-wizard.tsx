import { OnboardingWizard } from '@tanstack/onboarding-react'
import type { OnboardingFlowDef } from '@tanstack/onboarding-core'
import { onboardingProvider } from './onboarding-provider'
import './controls/team-picker-ui'

const AUTH_SEED = {
  auth: {
    email: 'jack@example.com',
    givenName: 'Jack',
    familyName: 'Herrington',
  },
}

export function DemoWizard({
  flow,
  onStatus,
}: {
  flow: OnboardingFlowDef
  onStatus: (status: string) => void
}) {
  return (
    <OnboardingWizard
      key={flow.id}
      flow={flow}
      provider={onboardingProvider}
      options={{
        seedContext: AUTH_SEED,
        submits: {
          'demo.createAccount': async (values) => {
            onStatus(`Created account for ${String(values.email)}`)
          },
        },
        onComplete: async (values) => {
          onStatus(`Completed ${flow.id}: ${JSON.stringify(values)}`)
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
  )
}
