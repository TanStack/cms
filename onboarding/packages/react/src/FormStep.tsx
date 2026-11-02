'use client'

import { useForm } from '@tanstack/react-form'
import type { FormStepDef, OnboardingMachine } from '@tanstack/onboarding-core'

function FieldError({ errors }: { errors: Array<unknown> }) {
  if (!errors.length) return null
  return (
    <em className="onboarding-field-error" role="alert">
      {errors.map(String).join(', ')}
    </em>
  )
}

export function OnboardingFormStep({
  step,
  machine,
  onSubmit,
}: {
  step: FormStepDef
  machine: OnboardingMachine
  onSubmit?: () => void | Promise<void>
}) {
  const snapshot = machine.getSnapshot()
  const defaultValues = Object.fromEntries(
    step.fields.map((field) => [
      field.name,
      snapshot.values[field.name] ?? field.defaultValue ?? '',
    ]),
  )

  const form = useForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      machine.setValues(value as Record<string, unknown>)
      const result = machine.validate({ currentStep: true })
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
      {step.fields.map((field) => (
        <form.Field
          key={field.name}
          name={field.name}
          validators={{
            onChange: ({ value }) => {
              if (field.readOnly) return undefined
              if (field.required !== false && (value === '' || value == null)) {
                return `${field.label ?? field.name} is required`
              }
              if (field.schema) {
                const result = field.schema['~standard'].validate(value)
                if (result instanceof Promise) return undefined
                if (result.issues?.length) {
                  return result.issues.map((i) => i.message).join(', ')
                }
              }
              return undefined
            },
          }}
          children={(fieldApi) => {
            const inputType = field.inputType ?? 'text'
            const id = `onboarding-field-${field.name}`
            return (
              <label className="onboarding-field" htmlFor={id}>
                <span>{field.label ?? field.name}</span>
                {inputType === 'textarea' ? (
                  <textarea
                    id={id}
                    name={fieldApi.name}
                    value={String(fieldApi.state.value ?? '')}
                    readOnly={field.readOnly}
                    onBlur={fieldApi.handleBlur}
                    onChange={(e) => fieldApi.handleChange(e.target.value)}
                  />
                ) : inputType === 'checkbox' ? (
                  <input
                    id={id}
                    type="checkbox"
                    name={fieldApi.name}
                    checked={Boolean(fieldApi.state.value)}
                    disabled={field.readOnly}
                    onBlur={fieldApi.handleBlur}
                    onChange={(e) => fieldApi.handleChange(e.target.checked)}
                  />
                ) : inputType === 'select' ? (
                  <select
                    id={id}
                    name={fieldApi.name}
                    value={String(fieldApi.state.value ?? '')}
                    disabled={field.readOnly}
                    onBlur={fieldApi.handleBlur}
                    onChange={(e) => fieldApi.handleChange(e.target.value)}
                  >
                    <option value="" disabled={field.required !== false}>
                      {field.description ?? 'Select…'}
                    </option>
                    {(field.options ?? []).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label ?? option.value}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={id}
                    type={inputType}
                    name={fieldApi.name}
                    value={String(fieldApi.state.value ?? '')}
                    readOnly={field.readOnly}
                    autoComplete={
                      inputType === 'password'
                        ? 'new-password'
                        : inputType === 'email'
                          ? 'email'
                          : undefined
                    }
                    onBlur={fieldApi.handleBlur}
                    onChange={(e) => {
                      const next =
                        inputType === 'number'
                          ? e.target.valueAsNumber
                          : e.target.value
                      fieldApi.handleChange(next as never)
                    }}
                  />
                )}
                <FieldError errors={fieldApi.state.meta.errors} />
              </label>
            )
          }}
        />
      ))}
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
