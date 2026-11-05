import type {
  OnboardingFieldDef,
  StandardSchemaV1,
  ValidationIssue,
} from './types'

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return (
    !!value &&
    typeof value === 'object' &&
    '~standard' in value &&
    typeof (value as StandardSchemaV1)['~standard']?.validate === 'function'
  )
}

type StandardResult = Awaited<
  ReturnType<StandardSchemaV1['~standard']['validate']>
>

function toValidationIssues(
  result: StandardResult,
  path: string,
): Array<ValidationIssue> {
  if (!result.issues) return []
  return result.issues.map((issue) => ({
    path:
      issue.path && issue.path.length
        ? [path, ...issue.path.map(String)]
            .filter((segment) => segment !== '')
            .join('.')
        : path,
    message: issue.message,
  }))
}

/**
 * Validate a value against a Standard Schema. Sync schemas return issues
 * synchronously; async schemas (promise results are explicitly allowed by
 * Standard Schema) return a promise of issues.
 */
export function validateStandardSchema(
  schema: StandardSchemaV1 | undefined,
  value: unknown,
  path: string,
): Array<ValidationIssue> | Promise<Array<ValidationIssue>> {
  if (!schema) return []
  const result = schema['~standard'].validate(value)
  if (result instanceof Promise) {
    return result.then((resolved) => toValidationIssues(resolved, path))
  }
  return toValidationIssues(result, path)
}

/**
 * Sync fast-path over `validateStandardSchema`: async schema results are
 * skipped (reported as no issues) — they are covered by the async validate
 * paths (`machine.validate`, `next()`, `completeFlow()`).
 */
export function validateStandardSchemaSync(
  schema: StandardSchemaV1 | undefined,
  value: unknown,
  path: string,
): Array<ValidationIssue> {
  const result = validateStandardSchema(schema, value, path)
  return result instanceof Promise ? [] : result
}

export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string' && value.trim() === '') return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

/**
 * Default value for a field when it declares none — keyed by `inputType`
 * (`checkbox` → `false`, `number` → `undefined`, everything else → `''`).
 */
export function defaultFieldValue(field: OnboardingFieldDef): unknown {
  if (field.defaultValue !== undefined) return field.defaultValue
  switch (field.inputType) {
    case 'checkbox':
      return false
    case 'number':
      return undefined
    default:
      return ''
  }
}

/**
 * Compose a field's required-ness and declared `schema` into a single
 * Standard Schema, so the machine and the Form adapter validate identically
 * from one source.
 *
 * - `readOnly` fields (and optional fields without a schema) return
 *   `undefined` — nothing to validate.
 * - Empty values fail with "<label> is required" when the field is required,
 *   and pass when it is optional (the inner schema only runs on non-empty
 *   values, matching the machine's historical behavior).
 * - Async inner schemas propagate: `validate` returns the inner Promise, so
 *   adapters can route the composed schema to async validator slots.
 */
export function fieldValidationSchema(
  field: OnboardingFieldDef,
): StandardSchemaV1 | undefined {
  if (field.readOnly) return undefined
  const required = field.required !== false
  const schema = field.schema
  if (!required && !schema) return undefined
  const label = field.label ?? field.name
  return {
    '~standard': {
      version: 1,
      vendor: 'tanstack-onboarding',
      validate: (value) => {
        if (isEmptyValue(value)) {
          return required
            ? { issues: [{ message: `${label} is required` }] }
            : { value }
        }
        if (!schema) return { value }
        return schema['~standard'].validate(value)
      },
    },
  }
}
