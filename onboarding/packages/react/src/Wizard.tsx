'use client'

import type { ReactNode } from 'react'
import { useStore } from '@tanstack/react-store'
import type {
  ControlStepDef,
  ConversationStepDef,
  FormStepDef,
  OnboardingFlowDef,
  OnboardingMachine,
  OnboardingMachineOptions,
  OnboardingValues,
} from '@tanstack/onboarding-core'
import { useOnboarding } from './useOnboarding'
import { OnboardingFormStep } from './FormStep'
import {
  OnboardingControl,
  OnboardingProvider,
  useControlComponentCheck,
} from './controls'
import type { OnboardingControlComponents } from './controls'
import type { OnboardingFieldComponents } from './form'

/**
 * Injectable wizard copy (F4.2). Every hardcoded string lives here so a
 * localized set drops in whole — the seam is string injection, no i18n library.
 * Step-level `submitLabel` still overrides `continue` for that step.
 */
export type OnboardingLabels = {
  back: string
  skip: string
  continue: string
  working: string
  completeTitle: string
  completeBody: string
  restart: string
  /** Progress line; receives 1-based current step, total, and the step's display title. */
  stepStatus: (
    current: number,
    total: number,
    title: string | undefined,
  ) => string
  /** Shown when a conversation step has no injected renderer. */
  missingConversationRenderer: ReactNode
}

export const defaultOnboardingLabels: OnboardingLabels = {
  back: 'Back',
  skip: 'Skip',
  continue: 'Continue',
  working: 'Working…',
  completeTitle: "You're all set",
  completeBody: 'Onboarding complete.',
  restart: 'Start over',
  stepStatus: (current, total, title) =>
    `Step ${current} of ${total}${title ? `: ${title}` : ''}`,
  missingConversationRenderer: (
    <p role="alert">
      Conversation step requires a <code>conversation</code> renderer on{' '}
      <code>OnboardingWizard</code> (e.g. <code>OnboardingChatStep</code> from{' '}
      <code>@tanstack/react-onboarding/chat</code>).
    </p>
  ),
}

/** Props shared by the step dispatch and the wizard chrome. */
type StepViewProps<TValues extends OnboardingValues = OnboardingValues> = {
  machine: OnboardingMachine<TValues>
  labels?: Partial<OnboardingLabels>
  conversation?: (
    step: ConversationStepDef,
    machine: OnboardingMachine<TValues>,
  ) => ReactNode
  fieldComponents?: OnboardingFieldComponents
  renderComplete?: (machine: OnboardingMachine<TValues>) => ReactNode
  /** Intercept a form step's submit (post-validation, pre-advance) — you own advancing (F4.4). */
  onFormSubmit?: (
    step: FormStepDef,
    machine: OnboardingMachine<TValues>,
  ) => void | Promise<void>
  /** Intercept a control step's Continue (pre-advance) — you own advancing (F4.4). */
  onControlContinue?: (
    step: ControlStepDef,
    machine: OnboardingMachine<TValues>,
  ) => void | Promise<void>
  /** Extra class on the step container(s). */
  className?: string
}

function labelsWith(partial?: Partial<OnboardingLabels>): OnboardingLabels {
  return partial
    ? { ...defaultOnboardingLabels, ...partial }
    : defaultOnboardingLabels
}

/**
 * The step dispatch + completion switching, extracted so headless consumers can
 * compose it directly (F4.1): machine + current step in, the right renderer out
 * — form / control / conversation (via the injected renderer) / completion.
 * `OnboardingWizard` renders it inside its own chrome. Render it inside an
 * `<OnboardingProvider>` so control components resolve.
 */
export function OnboardingStepView<
  TValues extends OnboardingValues = OnboardingValues,
>({
  machine,
  labels,
  conversation,
  fieldComponents,
  renderComplete,
  onFormSubmit,
  onControlContinue,
  className,
}: StepViewProps<TValues>) {
  useStore(machine.store)
  const flow = machine.flow
  const state = machine.state
  const step = machine.currentStep
  const l = labelsWith(labels)
  // F6.1: fail loudly in dev when a referenced control has no component.
  useControlComponentCheck(flow)

  if (state.complete) {
    return (
      <div className="onboarding-complete" data-onboarding-flow={flow.id}>
        {renderComplete ? (
          renderComplete(machine)
        ) : (
          <>
            <h2>{l.completeTitle}</h2>
            <p>{l.completeBody}</p>
            <div className="onboarding-wizard-nav">
              {state.history.length ? (
                <button
                  type="button"
                  className="onboarding-secondary"
                  onClick={() => machine.back()}
                >
                  {l.back}
                </button>
              ) : null}
              <button type="button" onClick={() => machine.reset()}>
                {l.restart}
              </button>
            </div>
          </>
        )}
      </div>
    )
  }

  if (step?.type === 'form') {
    return (
      <OnboardingFormStep
        key={step.id}
        step={step}
        machine={machine}
        fieldComponents={fieldComponents}
        labels={l}
        className={className}
        onSubmit={onFormSubmit ? () => onFormSubmit(step, machine) : undefined}
      />
    )
  }

  if (step?.type === 'control') {
    return (
      <section
        key={step.id}
        className={
          className
            ? `onboarding-control-step ${className}`
            : 'onboarding-control-step'
        }
      >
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
          onClick={() =>
            void (onControlContinue
              ? onControlContinue(step, machine)
              : machine.next())
          }
        >
          {l.continue}
        </button>
      </section>
    )
  }

  if (step?.type === 'conversation') {
    return (
      <>
        {conversation
          ? conversation(step, machine)
          : l.missingConversationRenderer}
      </>
    )
  }

  return null
}

interface OnboardingWizardBaseProps<
  TValues extends OnboardingValues = OnboardingValues,
> {
  /**
   * Renderer for conversation steps, injected so the AI stack stays optional.
   * Typically wraps `OnboardingChatStep` from `@tanstack/react-onboarding/chat`
   * with a provider (e.g. `createRemoteOnboardingProvider`).
   */
  conversation?: (
    step: ConversationStepDef,
    machine: OnboardingMachine<TValues>,
  ) => ReactNode
  /** Control UI components keyed by control id (instance-scoped). */
  controls?: OnboardingControlComponents
  /** Form field components (extend/override the defaults), keyed by name. */
  fieldComponents?: OnboardingFieldComponents
  renderComplete?: (machine: OnboardingMachine<TValues>) => ReactNode
  /** Injectable copy for i18n (F4.2). */
  labels?: Partial<OnboardingLabels>
  /** Intercept a form step's submit (post-validation, pre-advance) (F4.4). */
  onFormSubmit?: (
    step: FormStepDef,
    machine: OnboardingMachine<TValues>,
  ) => void | Promise<void>
  /** Intercept a control step's Continue (pre-advance) (F4.4). */
  onControlContinue?: (
    step: ControlStepDef,
    machine: OnboardingMachine<TValues>,
  ) => void | Promise<void>
  /** Extra class on the wizard root. */
  className?: string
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
  renderComplete,
  labels,
  onFormSubmit,
  onControlContinue,
  className,
}: OnboardingWizardBaseProps<TValues> & {
  machine: OnboardingMachine<TValues>
}) {
  // Subscribe here too so controlled machines (passed via the `machine` prop)
  // re-render the wizard even when the owner component doesn't re-render.
  useStore(machine.store)
  const flow = machine.flow
  const state = machine.state
  const step = machine.currentStep
  const l = labelsWith(labels)

  const stepView = (
    <OnboardingStepView
      machine={machine}
      labels={labels}
      conversation={conversation}
      fieldComponents={fieldComponents}
      renderComplete={renderComplete}
      onFormSubmit={onFormSubmit}
      onControlContinue={onControlContinue}
    />
  )

  return (
    <OnboardingProvider controls={controls}>
      <div
        className={
          className ? `onboarding-wizard ${className}` : 'onboarding-wizard'
        }
        data-onboarding-flow={flow.id}
        data-onboarding-step={step?.id}
        data-onboarding-step-type={step?.type}
        data-onboarding-status={state.complete ? 'complete' : state.status}
      >
        {state.complete ? (
          stepView
        ) : (
          <>
            <header className="onboarding-wizard-progress">
              <p aria-live="polite">
                {l.stepStatus(
                  state.stepIndex + 1,
                  state.totalSteps,
                  step?.title ?? step?.id,
                )}
              </p>
              <ol
                className="onboarding-progress-steps"
                aria-label="Onboarding progress"
              >
                {Array.from({ length: state.totalSteps }).map((_, index) => (
                  <li
                    key={index}
                    className="onboarding-progress-step"
                    aria-current={
                      index === state.stepIndex ? 'step' : undefined
                    }
                  />
                ))}
              </ol>
              <div className="onboarding-wizard-nav">
                <button
                  type="button"
                  className="onboarding-secondary"
                  disabled={
                    !state.history.length || state.status === 'submitting'
                  }
                  onClick={() => machine.back()}
                >
                  {l.back}
                </button>
                {step?.optional ? (
                  <button
                    type="button"
                    className="onboarding-secondary"
                    disabled={state.status === 'submitting'}
                    onClick={() => void machine.skip()}
                  >
                    {l.skip}
                  </button>
                ) : null}
              </div>
            </header>

            {stepView}

            {/* A3: one error channel per layer. While a form step is mounted,
                TanStack Form owns error display (field + form errors); the
                machine's `state.issues` render only for control / conversation
                steps and completion failures. */}
            {step?.type !== 'form' && state.issues.length ? (
              <ul className="onboarding-issues" aria-live="polite">
                {state.issues.map((issue) => (
                  <li key={`${issue.path}-${issue.message}`}>
                    {issue.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {state.error ? (
              <p
                role="alert"
                className="onboarding-error onboarding-error-flow"
              >
                {state.error}
              </p>
            ) : null}
          </>
        )}
      </div>
    </OnboardingProvider>
  )
}
