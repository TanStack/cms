/**
 * Incubating types for @tanstack/onboarding-core.
 * Expect churn while the workshop sketch hardens.
 */

export type OnboardingKind = 'account' | 'product' | 'custom'

/** Canned section id — used when merging packs and namespacing validate(). */
export type OnboardingNamespace = string

export type SystemPromptExtension = {
  prepend?: string
  append?: string
}

export type OnboardingSeedContext = {
  auth?: Record<string, unknown>
  profile?: Record<string, unknown>
  [key: string]: unknown
}

export type OnboardingFieldDef = {
  name: string
  label?: string
  /** Placeholder — Standard Schema / Zod bridge lands with Form integration. */
  schema?: unknown
  defaultValue?: unknown
  readOnly?: boolean
}

export type StepBase = {
  id: string
  /** Optional canned-section namespace for merged flows / scoped validate(). */
  namespace?: OnboardingNamespace
  optional?: boolean
}

export type FormStepDef = StepBase & {
  type: 'form'
  fields: Array<OnboardingFieldDef>
  submit?: string
}

export type ControlStepDef = StepBase & {
  type: 'control'
  control: string
  schema?: unknown
}

export type ConversationStepDef = StepBase & {
  type: 'conversation'
  collect?: unknown
  controls?: Array<string>
  tools?: Array<string>
}

export type OnboardingStepDef =
  | FormStepDef
  | ControlStepDef
  | ConversationStepDef

export type OnboardingFlowDef = {
  id: string
  kind: OnboardingKind
  persistence?: 'session' | 'local' | 'none' | string
  seed?: (ctx: OnboardingSeedContext) => Record<string, unknown>
  systemPrompt?: SystemPromptExtension
  steps: Array<OnboardingStepDef>
}

export type ValidateOptions = {
  /**
   * Limit validation to one or more canned-section namespaces.
   * Omit to validate the **whole flow** (default).
   */
  namespace?: OnboardingNamespace | Array<OnboardingNamespace>
}

export type ValidationIssue = {
  path: string
  message: string
  namespace?: OnboardingNamespace
}

export type ValidationResult = {
  ok: boolean
  issues: Array<ValidationIssue>
}
