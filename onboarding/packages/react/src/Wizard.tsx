'use client'

import type { ReactNode } from 'react'
import { useStore } from '@tanstack/react-store'
import type {
  ConversationStepDef,
  OnboardingFlowDef,
  OnboardingMachine,
  OnboardingMachineOptions,
  OnboardingValues,
} from '@tanstack/onboarding-core'
import { useOnboarding } from './useOnboarding'
import { OnboardingFormStep } from './FormStep'
import { OnboardingControl, OnboardingProvider } from './controls'
import type { OnboardingControlComponents } from './controls'
import type { OnboardingFieldComponents } from './form'

interface OnboardingWizardBaseProps<
  TValues extends OnboardingValues = OnboardingValues,
> {
  /**
   * Renderer for conversation steps, injected so the AI stack stays optional.
   * Typically wraps `OnboardingChatStep` from `@tanstack/react-onboarding/chat`
   * with a provider (e.g. `createRemoteOnboardingProvider`):
   *
   * ```tsx
   * conversation={(step, machine) => (
   *   <OnboardingChatStep step={step} machine={machine} provider={provider} />
   * )}
   * ```
   */
  conversation?: (
    step: ConversationStepDef,
    machine: OnboardingMachine<TValues>,
  ) => ReactNode
  /** Control UI components keyed by control id (instance-scoped). */
  controls?: OnboardingControlComponents
  /** Form field components (extend/override the defaults), keyed by name. */
  fieldComponents?: OnboardingFieldComponents
  children?: (machine: OnboardingMachine<TValues>) => ReactNode
  renderComplete?: (machine: OnboardingMachine<TValues>) => ReactNode
}

export type OnboardingWizardProps<
  TValues extends OnboardingValues = OnboardingValues,
> = OnboardingWizardBaseProps<TValues> &
  (
    | {
        /**
         * Controlled mode: render an externally created machine (from
         * `useOnboarding`), e.g. to also drive router/URL sync from the same
         * instance. `flow` and `options` live on the machine.
         */
        machine: OnboardingMachine<TValues>
        flow?: undefined
        options?: undefined
      }
    | {
        machine?: undefined
        flow: OnboardingFlowDef<TValues>
        options?: OnboardingMachineOptions<NoInfer<TValues>>
      }
  )

export function OnboardingWizard<
  TValues extends OnboardingValues = OnboardingValues,
>(props: OnboardingWizardProps<TValues>) {
  if (props.machine !== undefined) {
    return <OnboardingWizardInner {...props} machine={props.machine} />
  }
  return <UncontrolledOnboardingWizard {...props} />
}

function UncontrolledOnboardingWizard<
  TValues extends OnboardingValues = OnboardingValues,
>({
  flow,
  options,
  ...rest
}: OnboardingWizardBaseProps<TValues> & {
  flow: OnboardingFlowDef<TValues>
  options?: OnboardingMachineOptions<NoInfer<TValues>>
}) {
  const machine = useOnboarding(flow, options)
  return <OnboardingWizardInner {...rest} machine={machine} />
}

function OnboardingWizardInner<
  TValues extends OnboardingValues = OnboardingValues,
>({
  machine,
  conversation,
  controls,
  fieldComponents,
  children,
  renderComplete,
}: OnboardingWizardBaseProps<TValues> & {
  machine: OnboardingMachine<TValues>
}) {
  // Subscribe here too so controlled machines (passed via the `machine` prop)
  // re-render the wizard even when the owner component doesn't re-render.
  useStore(machine.store)
  const flow = machine.flow
  const state = machine.state
  const step = machine.currentStep

  if (children) {
    return (
      <OnboardingProvider controls={controls}>
        {children(machine)}
      </OnboardingProvider>
    )
  }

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
    <OnboardingProvider controls={controls}>
      <div
        className="onboarding-wizard"
        data-onboarding-flow={flow.id}
        data-onboarding-step={step?.id}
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
          <OnboardingFormStep
            key={step.id}
            step={step}
            machine={machine}
            fieldComponents={fieldComponents}
          />
        ) : null}

        {step?.type === 'control' ? (
          <section key={step.id} className="onboarding-control-step">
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
          conversation ? (
            conversation(step, machine)
          ) : (
            <p role="alert">
              Conversation step requires a <code>conversation</code> renderer on{' '}
              <code>OnboardingWizard</code> (e.g.{' '}
              <code>OnboardingChatStep</code> from{' '}
              <code>@tanstack/react-onboarding/chat</code>).
            </p>
          )
        ) : null}

        {/* A3: one error channel per layer. While a form step is mounted,
            TanStack Form owns error display (field `meta.errors`, form
            `errorMap`); the machine's `state.issues` list renders only for
            control / conversation steps and completion failures. */}
        {step?.type !== 'form' && state.issues.length ? (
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
    </OnboardingProvider>
  )
}
