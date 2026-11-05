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
import type { FormStepDef, OnboardingMachine } from '@tanstack/onboarding-core'

/**
 * Form-level (step `schema`) errors. Field-mapped issues render on their
 * fields; only root-level (unmapped) issues surface here.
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
    <em className="onboarding-form-error" role="alert">
      {messages.join(', ')}
    </em>
  )
}

export function OnboardingFormStep({
  step,
  machine,
  onSubmit,
  fieldComponents,
}: {
  step: FormStepDef
  machine: OnboardingMachine
  onSubmit?: () => void | Promise<void>
  /** App field components (extend/override the defaults), keyed by name. */
  fieldComponents?: OnboardingFieldComponents
}) {
  const form = useOnboardingForm({
    ...onboardingStepFormOptions(step, machine.state.values),
    validators: onboardingStepValidators(step),
    onSubmit: async ({ value }) => {
      machine.setValues(value)
      const result = await machine.validate({ currentStep: true })
      if (!result.ok) return
      if (onSubmit) await onSubmit()
      else await machine.next()
    },
  })

  return (
    <form
      className="onboarding-form-step"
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
            listeners={{
              // Live sync — the machine stays the source of truth while Form
              // owns per-keystroke state and validation display.
              onChange: ({ value }) => machine.setValue(field.name, value),
            }}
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
            {isSubmitting ? 'Working…' : (step.submitLabel ?? 'Continue')}
          </button>
        )}
      />
    </form>
  )
}
