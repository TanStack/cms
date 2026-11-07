import { OnboardingWizard, useOnboarding } from '@tanstack/react-onboarding'
import { OnboardingChatStep } from '@tanstack/react-onboarding/chat'
import type { OnboardingFlowDef } from '@tanstack/onboarding-core'
import { onboardingProvider } from './onboarding-provider'
import { useWizardRouterSync } from './router-sync'
import { teamPickerControl } from './controls/team-picker'
import { TeamPicker } from './controls/team-picker-ui'
import { setInterestsTool } from './flows/product'

const AUTH = {
  email: 'jack@example.com',
  givenName: 'Jack',
  familyName: 'Herrington',
}

// The account fields pre-filled from the signed-in user. `seed` is gone (F2.5);
// the app is the one source of initial values and computes them here.
const authInitialValues = {
  email: AUTH.email,
  firstName: AUTH.givenName,
  lastName: AUTH.familyName,
}

export function DemoWizard({
  flow,
  onStatus,
}: {
  flow: OnboardingFlowDef
  onStatus: (status: string) => void
}) {
  // The machine is created here (controlled mode) so the same instance can
  // drive both the wizard and the `?step=` URL sync.
  const machine = useOnboarding(flow, {
    context: { auth: AUTH },
    initialValues: authInitialValues,
    controls: [teamPickerControl],
    tools: [setInterestsTool],
    submits: {
      'demo.createAccount': async (values) => {
        onStatus(`Created account for ${String(values.email)}`)
      },
    },
    onComplete: async (values) => {
      onStatus(`Completed ${flow.id}: ${JSON.stringify(values)}`)
    },
  })
  useWizardRouterSync(machine)

  return (
    <OnboardingWizard
      key={flow.id}
      machine={machine}
      conversation={(step, m) => (
        <OnboardingChatStep
          step={step}
          machine={m}
          provider={onboardingProvider}
        />
      )}
      controls={{ 'sports.teamPicker': TeamPicker }}
      renderComplete={(m) => (
        <div className="done">
          <h2>Flow complete</h2>
          <pre>{JSON.stringify(m.state.values, null, 2)}</pre>
          <button type="button" onClick={() => m.reset()}>
            Reset flow
          </button>
        </div>
      )}
    />
  )
}
