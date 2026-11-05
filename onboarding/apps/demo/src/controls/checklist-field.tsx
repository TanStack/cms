import { FieldError, useFieldContext } from '@tanstack/react-onboarding'
import type { OnboardingFieldComponentProps } from '@tanstack/react-onboarding'

/**
 * Checkbox-group form field for multi-pick `options` — a custom TanStack Form
 * field component built on `useFieldContext()`, registered through the
 * wizard's `fieldComponents` map and selected per field with
 * `component: 'ChecklistField'`.
 */
export function ChecklistField({ field }: OnboardingFieldComponentProps) {
  const api = useFieldContext<Array<string>>()
  const selected = Array.isArray(api.state.value) ? api.state.value : []

  function toggle(value: string) {
    api.handleChange(
      selected.includes(value)
        ? selected.filter((v) => v !== value)
        : [...selected, value],
    )
  }

  return (
    <fieldset className="onboarding-field checklist">
      <legend>{field.label ?? field.name}</legend>
      {(field.options ?? []).map((option) => (
        <label key={option.value} className="checklist-option">
          <input
            type="checkbox"
            name={api.name}
            value={option.value}
            checked={selected.includes(option.value)}
            disabled={field.readOnly}
            onBlur={api.handleBlur}
            onChange={() => toggle(option.value)}
          />
          <span>{option.label ?? option.value}</span>
        </label>
      ))}
      <FieldError errors={api.state.meta.errors} />
    </fieldset>
  )
}
