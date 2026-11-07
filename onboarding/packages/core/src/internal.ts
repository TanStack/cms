/**
 * Cross-package plumbing (F9.1). These are shared with `@tanstack/react-onboarding`
 * and `@tanstack/onboarding-ai` but are **not** part of the product surface —
 * import them from `@tanstack/onboarding-core/internal`, not the main entry.
 * No stability guarantee beyond the needs of the sibling packages.
 */
export {
  isStandardSchema,
  validateStandardSchema,
  validateStandardSchemaSync,
  isEmptyValue,
  defaultFieldValue,
  fieldValidationSchema,
} from './schema'
export { writableFieldPaths } from './define'
