'use client'

import {
  createFormHook,
  createFormHookContexts,
  formOptions,
} from '@tanstack/react-form'
import { accountFields } from '@tanstack/onboarding-core'
import {
  defaultFieldValue,
  fieldValidationSchema,
} from '@tanstack/onboarding-core/internal'
import type { ComponentType } from 'react'
import type { StandardSchemaV1 as FormStandardSchema } from '@tanstack/react-form'
import type {
  AccountFieldName,
  FormStepDef,
  OnboardingFieldDef,
  StandardSchemaV1,
} from '@tanstack/onboarding-core'

/**
 * TanStack Form composition contexts for onboarding forms. Field components
 * read their field api with `useFieldContext()`; apps can build their own
 * components on the same contexts.
 */
export const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts()

/** Props every onboarding field component receives. */
export type OnboardingFieldComponentProps = {
  field: OnboardingFieldDef
}

export type OnboardingFieldComponent =
  ComponentType<OnboardingFieldComponentProps>

/** Field components keyed by component name (see `OnboardingFieldDef.component`). */
export type OnboardingFieldComponents = Record<string, OnboardingFieldComponent>

export function fieldErrorText(error: unknown): string {
  if (typeof error === 'string') return error
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof (error as { message: unknown }).message === 'string'
  ) {
    return (error as { message: string }).message
  }
  return String(error)
}

export function FieldError({ errors }: { errors: Array<unknown> }) {
  if (!errors.length) return null
  return (
    <em className="onboarding-error onboarding-error-field" role="alert">
      {errors.map(fieldErrorText).join(', ')}
    </em>
  )
}

function fieldDomId(field: OnboardingFieldDef) {
  return `onboarding-field-${field.name}`
}

function InputField({
  field,
  type,
  autoComplete,
}: OnboardingFieldComponentProps & {
  type: 'text' | 'email' | 'password'
  autoComplete?: string
}) {
  const api = useFieldContext<string>()
  const id = fieldDomId(field)
  return (
    <label className="onboarding-field" htmlFor={id}>
      <span>{field.label ?? field.name}</span>
      <input
        id={id}
        type={type}
        name={api.name}
        value={String(api.state.value ?? '')}
        readOnly={field.readOnly}
        autoComplete={autoComplete}
        onBlur={api.handleBlur}
        onChange={(e) => api.handleChange(e.target.value)}
      />
      <FieldError errors={api.state.meta.errors} />
    </label>
  )
}

export function TextField(props: OnboardingFieldComponentProps) {
  return <InputField {...props} type="text" />
}

export function EmailField(props: OnboardingFieldComponentProps) {
  return <InputField {...props} type="email" autoComplete="email" />
}

export function PasswordField(props: OnboardingFieldComponentProps) {
  return <InputField {...props} type="password" autoComplete="new-password" />
}

export function TextareaField({ field }: OnboardingFieldComponentProps) {
  const api = useFieldContext<string>()
  const id = fieldDomId(field)
  return (
    <label className="onboarding-field" htmlFor={id}>
      <span>{field.label ?? field.name}</span>
      <textarea
        id={id}
        name={api.name}
        value={String(api.state.value ?? '')}
        readOnly={field.readOnly}
        onBlur={api.handleBlur}
        onChange={(e) => api.handleChange(e.target.value)}
      />
      <FieldError errors={api.state.meta.errors} />
    </label>
  )
}

export function NumberField({ field }: OnboardingFieldComponentProps) {
  const api = useFieldContext<number | undefined>()
  const id = fieldDomId(field)
  const value = api.state.value
  return (
    <label className="onboarding-field" htmlFor={id}>
      <span>{field.label ?? field.name}</span>
      <input
        id={id}
        type="number"
        name={api.name}
        value={typeof value === 'number' && !Number.isNaN(value) ? value : ''}
        readOnly={field.readOnly}
        onBlur={api.handleBlur}
        onChange={(e) =>
          api.handleChange(
            e.target.value === '' ? undefined : e.target.valueAsNumber,
          )
        }
      />
      <FieldError errors={api.state.meta.errors} />
    </label>
  )
}

export function CheckboxField({ field }: OnboardingFieldComponentProps) {
  const api = useFieldContext<boolean>()
  const id = fieldDomId(field)
  return (
    <label className="onboarding-field" htmlFor={id}>
      <span>{field.label ?? field.name}</span>
      <input
        id={id}
        type="checkbox"
        name={api.name}
        checked={Boolean(api.state.value)}
        disabled={field.readOnly}
        onBlur={api.handleBlur}
        onChange={(e) => api.handleChange(e.target.checked)}
      />
      <FieldError errors={api.state.meta.errors} />
    </label>
  )
}

export function SelectField({ field }: OnboardingFieldComponentProps) {
  const api = useFieldContext<string>()
  const id = fieldDomId(field)
  return (
    <label className="onboarding-field" htmlFor={id}>
      <span>{field.label ?? field.name}</span>
      <select
        id={id}
        name={api.name}
        value={String(api.state.value ?? '')}
        disabled={field.readOnly}
        onBlur={api.handleBlur}
        onChange={(e) => api.handleChange(e.target.value)}
      >
        <option value="" disabled={field.required === true}>
          {field.description ?? 'Select…'}
        </option>
        {(field.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label ?? option.value}
          </option>
        ))}
      </select>
      <FieldError errors={api.state.meta.errors} />
    </label>
  )
}

/** Default field components, keyed by the names `inputType` maps to. */
export const defaultFieldComponents = {
  TextField,
  EmailField,
  PasswordField,
  TextareaField,
  NumberField,
  CheckboxField,
  SelectField,
}

const INPUT_TYPE_COMPONENTS: Record<
  NonNullable<OnboardingFieldDef['inputType']>,
  keyof typeof defaultFieldComponents
> = {
  text: 'TextField',
  email: 'EmailField',
  password: 'PasswordField',
  textarea: 'TextareaField',
  number: 'NumberField',
  checkbox: 'CheckboxField',
  select: 'SelectField',
}

/** Component name a field resolves to — `field.component` wins over `inputType`. */
export function fieldComponentName(field: OnboardingFieldDef): string {
  return field.component ?? INPUT_TYPE_COMPONENTS[field.inputType ?? 'text']
}

/** Resolve a field's component from the defaults merged with app overrides. */
export function resolveFieldComponent(
  field: OnboardingFieldDef,
  components?: OnboardingFieldComponents,
): OnboardingFieldComponent | undefined {
  const merged: OnboardingFieldComponents = {
    ...defaultFieldComponents,
    ...components,
  }
  return merged[fieldComponentName(field)]
}

/**
 * Build an app-scoped form hook (`createFormHook`) preloaded with the default
 * onboarding field components, optionally extended with app components.
 */
export function createOnboardingFormHook<
  // `ComponentType<any>` matches createFormHook's own constraint.
  // oxlint-disable-next-line typescript/no-explicit-any
  TFieldComponents extends Record<string, ComponentType<any>> = Record<
    never,
    never
  >,
>(extraFieldComponents?: TFieldComponents) {
  return createFormHook({
    fieldContext,
    formContext,
    formComponents: {},
    fieldComponents: {
      ...defaultFieldComponents,
      ...extraFieldComponents,
    },
  })
}

export const {
  useAppForm: useOnboardingForm,
  withForm: withOnboardingForm,
  withFieldGroup: withOnboardingFieldGroup,
} = createOnboardingFormHook()

type FormSchema = FormStandardSchema<never, unknown>

/**
 * Internal Form-slot routing (A5): `syncOnlySchema` / `asyncOnlySchema` split
 * one Standard Schema across Form's synchronous and asynchronous validator
 * slots so a sync slot never awaits. They are internal mechanics, **not** a
 * headline API and **not** a sync-result contract — an async schema in the
 * sync slot reports valid there and is handled by the async slot, never
 * silently dropped.
 *
 * Standard Schema wrapper that only reports synchronous results.
 */
export function syncOnlySchema(schema: StandardSchemaV1): FormSchema {
  const wrapped: StandardSchemaV1 = {
    '~standard': {
      version: 1,
      vendor: 'tanstack-react-onboarding',
      validate: (value) => {
        const result = schema['~standard'].validate(value)
        return result instanceof Promise ? { value } : result
      },
    },
  }
  return wrapped as FormSchema
}

/**
 * Standard Schema wrapper that only reports asynchronous results — the sync
 * counterpart of `syncOnlySchema`, for `onChangeAsync` / `onSubmitAsync`.
 */
export function asyncOnlySchema(schema: StandardSchemaV1): FormSchema {
  const wrapped: StandardSchemaV1 = {
    '~standard': {
      version: 1,
      vendor: 'tanstack-react-onboarding',
      validate: (value) => {
        const result = schema['~standard'].validate(value)
        return result instanceof Promise ? result : { value }
      },
    },
  }
  return wrapped as FormSchema
}

/**
 * TanStack Form validators for one onboarding field: the composed
 * required + schema Standard Schema (`fieldValidationSchema`) is passed
 * directly to `onChange`, with async schemas flowing to `onChangeAsync`.
 */
export function onboardingFieldValidators(field: OnboardingFieldDef):
  | {
      onChange: FormSchema
      onChangeAsync: FormSchema
      asyncDebounceMs: number
    }
  | undefined {
  const schema = fieldValidationSchema(field)
  if (!schema) return undefined
  return {
    onChange: syncOnlySchema(schema),
    onChangeAsync: asyncOnlySchema(schema),
    asyncDebounceMs: 300,
  }
}

type StepIssue = {
  message: string
  path?: ReadonlyArray<unknown>
}

function issuePathHead(issue: StepIssue): string {
  const head = issue.path?.[0]
  if (head == null) return ''
  if (typeof head === 'object' && 'key' in head) {
    return String((head as { key: unknown }).key)
  }
  return String(head)
}

/**
 * Map step-schema issues onto the step's fields: issues pathed at a known
 * field land on that field; everything else becomes a form-level message.
 * (Unknown paths must not reach the `fields` error map — they would create
 * phantom field errors no field instance ever clears.)
 */
function mapStepIssues(
  issues: ReadonlyArray<StepIssue> | undefined,
  fieldNames: ReadonlySet<string>,
): { form?: string; fields: Record<string, string> } | undefined {
  if (!issues?.length) return undefined
  const fields: Record<string, string> = {}
  const formMessages: Array<string> = []
  for (const issue of issues) {
    const key = issuePathHead(issue)
    if (key && fieldNames.has(key)) {
      fields[key] = fields[key]
        ? `${fields[key]}, ${issue.message}`
        : issue.message
    } else {
      formMessages.push(issue.message)
    }
  }
  return {
    form: formMessages.length ? formMessages.join(', ') : undefined,
    fields,
  }
}

/**
 * Form-level validators for a form step's optional cross-field `schema`,
 * wired as `onSubmit` (async schemas flow to `onSubmitAsync`). Issues pathed
 * at step fields render on those fields; root issues render as a form error.
 */
export function onboardingStepValidators(step: FormStepDef) {
  const schema = step.schema
  if (!schema) return undefined
  const fieldNames: ReadonlySet<string> = new Set(
    step.fields.map((field) => field.name),
  )
  return {
    onSubmit: ({ value }: { value: unknown }) => {
      const result = schema['~standard'].validate(value)
      // Async step schemas are handled by onSubmitAsync below.
      if (result instanceof Promise) return undefined
      return mapStepIssues(result.issues, fieldNames)
    },
    onSubmitAsync: async ({ value }: { value: unknown }) => {
      const result = schema['~standard'].validate(value)
      if (!(result instanceof Promise)) return undefined
      const resolved = await result
      return mapStepIssues(resolved.issues, fieldNames)
    },
  }
}

/**
 * Shared `formOptions` for a form step: default values from the machine's
 * current values with `inputType`-aware fallbacks. Reused by
 * `OnboardingFormStep` and available to apps building their own step forms.
 */
export function onboardingStepFormOptions(
  step: FormStepDef,
  currentValues: Record<string, unknown> = {},
) {
  const defaultValues: Record<string, unknown> = {}
  for (const field of step.fields) {
    defaultValues[field.name] =
      currentValues[field.name] ?? defaultFieldValue(field)
  }
  return formOptions({ defaultValues })
}

export type AccountFieldGroupValues = {
  firstName: string
  lastName: string
  email: string
  password: string
}

export const accountFieldGroupDefaults: AccountFieldGroupValues = {
  firstName: '',
  lastName: '',
  email: '',
  password: '',
}

type AccountFieldGroupProps = {
  /** Standard Schemas per account field (e.g. zod). */
  schemas?: Partial<Record<AccountFieldName, StandardSchemaV1>>
  /** Per-field read-only flags. */
  readOnly?: Partial<Record<AccountFieldName, boolean>>
}

/**
 * The canned account section as a TanStack Form field group — embed it in any
 * app form built with `useOnboardingForm` (or `createOnboardingFormHook`):
 *
 * ```tsx
 * <AccountFieldGroup
 *   form={form}
 *   fields={{ firstName: 'firstName', lastName: 'lastName', email: 'email', password: 'password' }}
 *   schemas={{ email: z.email(), password: z.string().min(8) }}
 * />
 * ```
 *
 * The framework-neutral `accountFields()` preset in core remains the source of
 * the field definitions.
 */
export const AccountFieldGroup = withOnboardingFieldGroup({
  defaultValues: accountFieldGroupDefaults,
  props: {} as AccountFieldGroupProps,
  render: function AccountFieldGroupRender({ group, schemas, readOnly }) {
    const fields = accountFields({
      include: ['firstName', 'lastName', 'email', 'password'],
      schemas,
      readOnly,
    })
    return (
      <>
        {fields.map((field) => (
          <group.AppField
            key={field.name}
            name={field.name as keyof AccountFieldGroupValues}
            validators={onboardingFieldValidators(field)}
            children={() => {
              const Component = resolveFieldComponent(field)
              return Component ? <Component field={field} /> : null
            }}
          />
        ))}
      </>
    )
  },
})
