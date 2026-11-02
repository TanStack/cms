'use client'

import { useState } from 'react'
import type { ReactNode } from 'react'
import { createOnboardingMachine } from '@tanstack/onboarding-core'
import type {
  OnboardingFlowDef,
  OnboardingMachine,
  OnboardingSeedContext,
} from '@tanstack/onboarding-core'

/**
 * Headless React hook over the incubating wizard machine.
 * TanStack Form field bindings land in a follow-up spike.
 */
export function useOnboarding(
  flow: OnboardingFlowDef,
  options: {
    seedContext?: OnboardingSeedContext
    initialValues?: Record<string, unknown>
  } = {},
): OnboardingMachine {
  const [machine] = useState(() => createOnboardingMachine(flow, options))
  return machine
}

export function OnboardingWizard({
  flow,
  seedContext,
  children,
}: {
  flow: OnboardingFlowDef
  seedContext?: OnboardingSeedContext
  children?: (machine: OnboardingMachine) => ReactNode
}) {
  const machine = useOnboarding(flow, { seedContext })
  const step = machine.currentStep
  return (
    <div data-onboarding-flow={flow.id} data-onboarding-step={step?.id}>
      {children ? (
        children(machine)
      ) : (
        <p>
          Step {(machine.stepIndex ?? 0) + 1} of {flow.steps.length}
          {step ? `: ${step.id}` : ''}
        </p>
      )}
    </div>
  )
}
