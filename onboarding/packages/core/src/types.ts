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

/**
 * Minimal Standard Schema v1 surface (Zod / Valibot / ArkType). Generic over
 * input/output so a flow-level schema can drive value inference; both default
 * to `unknown`, so `StandardSchemaV1` without arguments keeps working.
 */
export type StandardSchemaV1<TInput = unknown, TOutput = TInput> = {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (value: unknown) =>
      | { value: TOutput; issues?: undefined }
      | {
          issues: ReadonlyArray<{
            message: string
            path?: ReadonlyArray<unknown>
          }>
        }
      | Promise<
          | { value: TOutput; issues?: undefined }
          | {
              issues: ReadonlyArray<{
                message: string
                path?: ReadonlyArray<unknown>
              }>
            }
        >
    /** Type-inference phantom (per the Standard Schema spec) — never set at runtime. */
    readonly types?: {
      readonly input: TInput
      readonly output: TOutput
    }
  }
}

/** Value shape a flow can be generic over. */
export type OnboardingValues = Record<string, unknown>

/** Values type carried by a flow definition (from its flow-level `schema`). */
export type InferFlowValues<TFlow> =
  TFlow extends OnboardingFlowDef<infer TValues> ? TValues : never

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
  /**
   * Name of the field component the framework adapter should render (e.g. a
   * key in the react adapter's `fieldComponents` map). Defaults to the
   * component mapped from `inputType`.
   */
  component?: string
  schema?: StandardSchemaV1
  defaultValue?: unknown
  readOnly?: boolean
  required?: boolean
  /**
   * Whether the field's value may be written to the persistence snapshot
   * (session/localStorage). Defaults to `true`, except for
   * `inputType: 'password'` fields which default to `false` so secrets never
   * land in plaintext storage. Set explicitly to override either default.
   */
  persist?: boolean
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
  /**
   * Step-level Standard Schema for cross-field rules (password confirmation,
   * etc.). Validated against the whole values object by the machine and wired
   * as a form-level `onSubmit` validator by the react adapter.
   */
  schema?: StandardSchemaV1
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

export type OnboardingFlowDef<
  TValues extends OnboardingValues = OnboardingValues,
> = {
  id: string
  kind: OnboardingKind
  persistence?: 'session' | 'local' | 'none'
  /**
   * Optional flow-level Standard Schema describing the collected values. A
   * typing seam only (not validated at runtime yet): it infers `TValues`,
   * which types `machine.state.values`, `setValue` paths, the `seed` return,
   * `onComplete`, and submit handlers.
   */
  schema?: StandardSchemaV1<TValues>
  seed?: (ctx: OnboardingSeedContext) => Partial<NoInfer<TValues>>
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
  /**
   * Optional hint for the control's UI component. No longer consulted by the
   * React adapter — components are resolved by control `id` via the wizard's
   * `controls` map / `OnboardingProvider` context, not by this field.
   */
  ui?: string
}

/** Tool call recorded on a chat message (mirrors the ai package's ToolCall). */
export type OnboardingChatToolCall = {
  id?: string
  name: string
  arguments?: Record<string, unknown>
}

/**
 * Conversation-step chat message, stored on the machine keyed by step id so
 * transcripts survive remounts/navigation (and persistence restores).
 * Structurally identical to the ai package's `ChatMessage`.
 */
export type OnboardingChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** Tool calls requested by an assistant message. */
  toolCalls?: Array<OnboardingChatToolCall>
  /** On `tool` messages: the id of the call this result answers. */
  toolCallId?: string
  name?: string
}

export type PersistSnapshot = {
  flowId: string
  stepId: string
  values: Record<string, unknown>
  history: Array<string>
  complete: boolean
  /** Conversation-step transcripts, keyed by step id. */
  chat?: Record<string, Array<OnboardingChatMessage>>
}

export type PersistenceAdapter = {
  load: (flowId: string) => PersistSnapshot | null
  save: (snapshot: PersistSnapshot) => void
  clear: (flowId: string) => void
}

export type SubmitHandler<TValues extends OnboardingValues = OnboardingValues> =
  (
    values: TValues,
    ctx: { step: OnboardingStepDef; flow: OnboardingFlowDef<TValues> },
  ) => Promise<void> | void

export type OnboardingMachineState = {
  /**
   * Position of the current step within the *visible* steps. Always derived
   * from `stepId` — `stepId` is the single source of truth; the index is
   * recomputed whenever values change step visibility (`when`).
   */
  stepIndex: number
  stepId: string
  values: Record<string, unknown>
  history: Array<string>
  complete: boolean
  status: 'ready' | 'submitting' | 'error'
  error: string | null
  issues: Array<ValidationIssue>
  /** Conversation-step transcripts, keyed by step id. */
  chat: Record<string, Array<OnboardingChatMessage>>
}
