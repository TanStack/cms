/**
 * Incubating types for @tanstack/onboarding-core.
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

/** Minimal Standard Schema v1 surface (Zod / Valibot / ArkType). */
export type StandardSchemaV1 = {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (value: unknown) =>
      | { value: unknown; issues?: undefined }
      | {
          issues: ReadonlyArray<{
            message: string
            path?: ReadonlyArray<unknown>
          }>
        }
      | Promise<
          | { value: unknown; issues?: undefined }
          | {
              issues: ReadonlyArray<{
                message: string
                path?: ReadonlyArray<unknown>
              }>
            }
        >
  }
}

export type OnboardingFieldOption = {
  value: string
  label?: string
}

export type OnboardingFieldDef = {
  name: string
  label?: string
  description?: string
  inputType?:
    | 'text'
    | 'email'
    | 'password'
    | 'textarea'
    | 'number'
    | 'checkbox'
    | 'select'
  /** Options for `inputType: 'select'`. */
  options?: Array<OnboardingFieldOption>
  schema?: StandardSchemaV1
  defaultValue?: unknown
  readOnly?: boolean
  required?: boolean
}

export type StepContext = {
  values: Record<string, unknown>
  seed: OnboardingSeedContext
}

export type StepBase = {
  id: string
  /** Optional canned-section namespace for merged flows / scoped validate(). */
  namespace?: OnboardingNamespace
  optional?: boolean
  title?: string
  description?: string
  when?: (ctx: StepContext) => boolean
}

export type FormStepDef = StepBase & {
  type: 'form'
  fields: Array<OnboardingFieldDef>
  /** Adapter id resolved via machine submits map. */
  submit?: string
  /** Submit button label (defaults to "Continue"). */
  submitLabel?: string
}

export type ControlStepDef = StepBase & {
  type: 'control'
  control: string
  /** Value path(s) this control writes — defaults to control id. */
  path?: string
  schema?: StandardSchemaV1
}

export type ConversationStepDef = StepBase & {
  type: 'conversation'
  /** Standard Schema for values that must be collected before leaving. */
  collect?: StandardSchemaV1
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
  persistence?: 'session' | 'local' | 'none'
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
  /** Validate only the current step. */
  currentStep?: boolean
}

export type ValidationIssue = {
  path: string
  message: string
  namespace?: OnboardingNamespace
  stepId?: string
}

export type ValidationResult = {
  ok: boolean
  issues: Array<ValidationIssue>
}

export type OnboardingToolDef = {
  name: string
  description: string
  parameters?: StandardSchemaV1 | Record<string, unknown>
  /** Execute app-side tool; write collected values through `ctx.setValue` / `ctx.setValues`. */
  execute?: (
    args: Record<string, unknown>,
    ctx: OnboardingToolContext,
  ) => Promise<unknown> | unknown
}

export type OnboardingToolContext = {
  values: Record<string, unknown>
  setValue: (path: string, value: unknown) => void
  setValues: (patch: Record<string, unknown>) => void
}

export type OnboardingControlDef = {
  id: string
  schema?: StandardSchemaV1
  tool?: OnboardingToolDef
  /** Framework adapters look this up (e.g. React component id). */
  ui?: string
}

export type PersistSnapshot = {
  flowId: string
  stepId: string
  values: Record<string, unknown>
  history: Array<string>
  complete: boolean
}

export type PersistenceAdapter = {
  load: (flowId: string) => PersistSnapshot | null
  save: (snapshot: PersistSnapshot) => void
  clear: (flowId: string) => void
}

export type SubmitHandler = (
  values: Record<string, unknown>,
  ctx: { step: OnboardingStepDef; flow: OnboardingFlowDef },
) => Promise<void> | void

export type OnboardingMachineState = {
  stepIndex: number
  stepId: string
  values: Record<string, unknown>
  history: Array<string>
  complete: boolean
  status: 'ready' | 'submitting' | 'error'
  error: string | null
  issues: Array<ValidationIssue>
}
