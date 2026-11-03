'use client'

import type { ReactNode } from 'react'
import type {
  OnboardingFlowDef,
  OnboardingMachine,
  OnboardingMachineOptions,
} from '@tanstack/onboarding-core'
import type { OnboardingAiProvider } from '@tanstack/onboarding-ai'
import { useOnboarding } from './useOnboarding'
import { OnboardingFormStep } from './FormStep'
import { OnboardingChatStep } from './ChatStep'
import { OnboardingControl } from './controls'

export function OnboardingWizard({
  flow,
  options,
  provider,
  adapter,
  children,
  renderComplete,
}: {
  flow: OnboardingFlowDef
  options?: OnboardingMachineOptions
  /** Provider for conversation steps — scripted, custom, or `createRemoteOnboardingProvider`. */
  provider?: OnboardingAiProvider
  /** Live `@tanstack/ai` text adapter. Server-only; in the browser use a remote provider. */
  adapter?: unknown
  children?: (
    machine: OnboardingMachine & {
      state: ReturnType<OnboardingMachine['getSnapshot']>
    },
  ) => ReactNode
  renderComplete?: (machine: OnboardingMachine) => ReactNode
}) {
  const machine = useOnboarding(flow, options)
  const { state } = machine
  const step = machine.currentStep

  if (children) return <>{children(machine)}</>

  if (state.complete) {
    return (
      <div className="onboarding-complete" data-onboarding-flow={flow.id}>
        {renderComplete ? (
          renderComplete(machine)
        ) : (
          <>
            <h2>You&apos;re all set</h2>
            <p>Onboarding complete.</p>
          </>
        )}
      </div>
    )
  }

  return (
    <div
      className="onboarding-wizard"
      data-onboarding-flow={flow.id}
      data-onboarding-step={step?.id}
      data-onboarding-kind={flow.kind}
    >
      <header className="onboarding-wizard-progress">
        <p>
          Step {state.stepIndex + 1} of {machine.getFlowState().totalSteps}
          {step?.title ? `: ${step.title}` : step ? `: ${step.id}` : ''}
        </p>
        <div className="onboarding-wizard-nav">
          <button
            type="button"
            className="secondary"
            disabled={!state.history.length || state.status === 'submitting'}
            onClick={() => machine.back()}
          >
            Back
          </button>
          {step?.optional ? (
            <button
              type="button"
              className="secondary"
              disabled={state.status === 'submitting'}
              onClick={() => void machine.skip()}
            >
              Skip
            </button>
          ) : null}
        </div>
      </header>

      {step?.type === 'form' ? (
        <OnboardingFormStep step={step} machine={machine} />
      ) : null}

      {step?.type === 'control' ? (
        <section className="onboarding-control-step">
          {step.title ? <h2>{step.title}</h2> : null}
          {step.description ? <p>{step.description}</p> : null}
          <OnboardingControl
            id={step.control}
            path={step.path}
            machine={machine}
          />
          <button
            type="button"
            disabled={state.status === 'submitting'}
            onClick={() => void machine.next()}
          >
            Continue
          </button>
        </section>
      ) : null}

      {step?.type === 'conversation' ? (
        provider || adapter ? (
          <OnboardingChatStep
            step={step}
            machine={machine}
            provider={provider}
            adapter={adapter}
          />
        ) : (
          <p role="alert">
            Conversation step requires an AI provider or TanStack AI adapter on{' '}
            <code>OnboardingWizard</code>.
          </p>
        )
      ) : null}

      {state.issues.length ? (
        <ul className="onboarding-issues" aria-live="polite">
          {state.issues.map((issue) => (
            <li key={`${issue.path}-${issue.message}`}>{issue.message}</li>
          ))}
        </ul>
      ) : null}
      {state.error ? (
        <p role="alert" className="onboarding-error">
          {state.error}
        </p>
      ) : null}
    </div>
  )
}
