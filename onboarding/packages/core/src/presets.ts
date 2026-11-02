import type { OnboardingFieldDef, StandardSchemaV1 } from './types'

export type AccountFieldName =
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'password'
  | 'displayName'

const DEFAULTS: Record<AccountFieldName, Omit<OnboardingFieldDef, 'schema'>> = {
  firstName: {
    name: 'firstName',
    label: 'First name',
    inputType: 'text',
    required: true,
    defaultValue: '',
  },
  lastName: {
    name: 'lastName',
    label: 'Last name',
    inputType: 'text',
    required: true,
    defaultValue: '',
  },
  email: {
    name: 'email',
    label: 'Email',
    inputType: 'email',
    required: true,
    defaultValue: '',
  },
  password: {
    name: 'password',
    label: 'Password',
    inputType: 'password',
    required: true,
    defaultValue: '',
  },
  displayName: {
    name: 'displayName',
    label: 'Display name',
    inputType: 'text',
    required: false,
    defaultValue: '',
  },
}

/**
 * Declarative account-setup fields. Pass Standard Schema (e.g. Zod) per field
 * via `schemas` — the package stays schema-library agnostic.
 */
export function accountFields(
  options: {
    include?: Array<AccountFieldName>
    schemas?: Partial<Record<AccountFieldName, StandardSchemaV1>>
    readOnly?: Partial<Record<AccountFieldName, boolean>>
  } = {},
): Array<OnboardingFieldDef> {
  const include =
    options.include ??
    (['firstName', 'lastName', 'email', 'password'] as Array<AccountFieldName>)
  return include.map((name) => ({
    ...DEFAULTS[name],
    schema: options.schemas?.[name],
    readOnly: options.readOnly?.[name] ?? false,
  }))
}
