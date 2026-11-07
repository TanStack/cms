'use client'

import {
  fieldComponentName,
  fieldErrorText,
  onboardingFieldValidators,
  onboardingStepFormOptions,
  onboardingStepValidators,
  resolveFieldComponent,
  useOnboardingForm,
} from './form'
import type { OnboardingFieldComponents } from './form'
import type { OnboardingLabels } from './Wizard'
import type { FormStepDef, OnboardingMachine } from '@tanstack/onboarding-core'

/**
 * Form-level (step `schema`) errors — the step-level error channel (F5.3). Only
 * root-level (unmapped) issues surface here; field-mapped issues render on
 * their fields.
 */
function FormLevelErrors({ error }: { error: unknown }) {
  if (!error) return null
  const messages: Array<string> = []
  if (typeof error === 'string') {
    messages.push(error)
  } else if (Array.isArray(error)) {
    for (const issue of error) messages.push(fieldErrorText(issue))
  }
  if (!messages.length) return null
  return (
    <em className="onboarding-error onboarding-error-step" role="alert">
      {messages.join(', ')}
    </em>
  )
}

export function OnboardingFormStep({
  step,
  machine,
  onSubmit,
  fieldComponents,
  labels,
  className,
}: {
  step: FormStepDef
  machine: OnboardingMachine
  onSubmit?: () => void | Promise<void>
  /** App field components (extend/override the defaults), keyed by name. */
  fieldComponents?: OnboardingFieldComponents
  /** Wizard copy (continue / working labels). */
  labels?: Pick<OnboardingLabels, 'continue' | 'working'>
  /** Extra class on the form element. */
  className?: string
}) {
  const continueLabel = labels?.continue ?? 'Continue'
  const workingLabel = labels?.working ?? 'Working…'
  // Stacking (A1/A2): TanStack Form owns this step's field state and validation
  // while it is mounted. The machine is touched at exactly two moments — mount
  // (defaults initialize from machine values) and submit (the validated values
  // are committed via `setValues`, then the machine advances). There is no
  // per-keystroke sync, and the machine does not re-validate what Form just
  // validated: `next({ skipStepValidation: true })` skips the redundant pass.
  const form = useOnboardingForm({
    ...onboardingStepFormOptions(step, machine.state.values),
    validators: onboardingStepValidators(step),
    onSubmit: async ({ value }) => {
      machine.setValues(value)
      if (onSubmit) await onSubmit()
      else await machine.next({ skipStepValidation: true })
    },
  })

  return (
    <form
      className={
        className ? `onboarding-form-step ${className}` : 'onboarding-form-step'
      }
      onSubmit={(e) => {
        e.preventDefault()
        e.stopPropagation()
        void form.handleSubmit()
      }}
    >
      {step.title ? <h2>{step.title}</h2> : null}
      {step.description ? <p>{step.description}</p> : null}
      {step.fields.map((field) => {
        const Component = resolveFieldComponent(field, fieldComponents)
        return (
          <form.AppField
            key={field.name}
            name={field.name}
            validators={onboardingFieldValidators(field)}
            children={() =>
              Component ? (
                <Component field={field} />
              ) : (
                <p role="alert">
                  No field component named{' '}
                  <code>{fieldComponentName(field)}</code> for field{' '}
                  <code>{field.name}</code>.
                </p>
              )
            }
          />
        )
      })}
      <form.Subscribe
        selector={(s) => s.errorMap.onSubmit}
        children={(error) => <FormLevelErrors error={error} />}
      />
      <form.Subscribe
        selector={(s) => s.isSubmitting}
        children={(isSubmitting) => (
          <button type="submit" disabled={isSubmitting}>
            {isSubmitting ? workingLabel : (step.submitLabel ?? continueLabel)}
          </button>
        )}
      />
    </form>
  )
}
