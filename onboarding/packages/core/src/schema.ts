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
 * Synchronous validate entry point. One stated sync/async contract (F3.4): an
 * async schema result is **never silently dropped from a result that claims to
 * be synchronous** — this throws a real `Error` naming the path and pointing at
 * the async API instead of returning a misleading empty result. Callers that
 * tolerate async (the machine's `canAdvance()` fast-path, `requiredNext`) route
 * async away via `validateStandardSchema`'s promise branch; they do not call
 * this. React validators route async to their own async slots (see
 * `syncOnlySchema` / `asyncOnlySchema`).
 */
export function validateStandardSchemaSync(
  schema: StandardSchemaV1 | undefined,
  value: unknown,
  path: string,
): Array<ValidationIssue> {
  const result = validateStandardSchema(schema, value, path)
  if (result instanceof Promise) {
    throw new Error(
      `Schema for "${path || 'value'}" is asynchronous and cannot be validated synchronously — use the async validate API (machine.validate() / validateStandardSchema()).`,
    )
  }
  return result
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
 * The Standard Schema used to validate a single field — its **declared
 * `schema` only** (F3.2). Required-by-default is repealed: `field.required` is
 * a UI hint and is not consulted here. Requiredness is expressed through the
 * declared schema (e.g. `z.string().min(1)`, `z.email()`).
 *
 * - `readOnly` fields, and fields with no declared schema, return `undefined` —
 *   nothing to validate (an optional, schemaless field passes empty
 *   everywhere).
 * - When a schema is declared it validates the value directly (including the
 *   empty case — the schema decides). Async schemas propagate as promises so
 *   adapters can route them to async validator slots.
 */
export function fieldValidationSchema(
  field: OnboardingFieldDef,
): StandardSchemaV1 | undefined {
  if (field.readOnly) return undefined
  return field.schema
}
