import type { StandardSchemaV1, ValidationIssue } from './types'

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return (
    !!value &&
    typeof value === 'object' &&
    '~standard' in value &&
    typeof (value as StandardSchemaV1)['~standard']?.validate === 'function'
  )
}

export function validateStandardSchemaSync(
  schema: StandardSchemaV1 | undefined,
  value: unknown,
  path: string,
): Array<ValidationIssue> {
  if (!schema) return []
  const result = schema['~standard'].validate(value)
  if (result instanceof Promise) {
    throw new Error(
      `Async Standard Schema validation is not supported for path "${path}" in the headless machine. Use sync schemas or validate in the Form adapter.`,
    )
  }
  if (!result.issues) return []
  return result.issues.map((issue) => ({
    path:
      issue.path && issue.path.length
        ? [path, ...issue.path.map(String)].join('.')
        : path,
    message: issue.message,
  }))
}

export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string' && value.trim() === '') return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}
