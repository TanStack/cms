/**
 * Incubating types for @tanstack/onboarding-core.
 */

/** Canned section id — used when merging flows and namespacing validate(). */
export type OnboardingNamespace = string

export type SystemPromptExtension = {
  prepend?: string
  append?: string
}

/**
 * App-supplied context passed to `createOnboardingMachine(flow, { context })`
 * and handed to each step's `when` predicate. A read-only input describing the
 * surrounding app (signed-in user, profile, feature flags, …) — it does not
 * seed values (use `initialValues` for that).
 */
export type OnboardingContext = {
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
  /**
   * Declared UI hint (default **false**) — drives the required marker and the
   * select placeholder behaviour. **Not** consumed by core validation:
   * requiredness is expressed through field/step schemas (and TanStack Form
   * validators), never by this flag.
   */
  required?: boolean
  /**
   * Whether the field's value may appear in the persistable snapshot handed to
   * `onSave` (and in the AI-facing `getFlowState()` view). Defaults to `true`,
   * except for `inputType: 'password'` fields which default to `false` so
   * secrets never reach app storage or the model. Set explicitly to override
   * either default. This is a *definition* concern — the app owns the actual
   * storage via the `onSave` / `initialSnapshot` hooks (F7.6).
   */
  persist?: boolean
}

export type StepContext = {
  values: Record<string, unknown>
  context: OnboardingContext
}

export type StepBase = {
  id: string
  /** Optional canned-section namespace for merged flows / scoped validate(). */
  namespace?: OnboardingNamespace
  optional?: boolean
  title?: string
  description?: string
  /**
   * Visibility predicate. Must be **pure and cheap** — it runs on every state
   * publish (any value change), against `{ values, context }`.
   */
  when?: (ctx: StepContext) => boolean
}

export type FormStepDef = StepBase & {
  type: 'form'
  fields: Array<OnboardingFieldDef>
  /**
   * Step-level Standard Schema for cross-field rules (password confirmation,
   * etc.). Validated against the whole values object by the machine (headless
   * path) and wired as a form-level `onSubmit` validator by the react adapter.
   *
   * React constraint: in the Form path this schema runs in Form's synchronous
   * `onSubmit` slot, so it must be sync-capable (async rules flow to
   * `onSubmitAsync`); a schema that is async in the sync slot is reported as
   * valid there and handled by the async slot, never silently dropped.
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

/**
 * A control embedded in a conversation step. The string form uses the control
 * id as its value path (back-compat); the object form lets an embedded control
 * declare its own value `path`, at parity with `ControlStepDef` (F6.6 / 8e).
 */
export type ConversationControlRef = string | { control: string; path?: string }

export type ConversationStepDef = StepBase & {
  type: 'conversation'
  /** Standard Schema for values that must be collected before leaving. */
  collect?: StandardSchemaV1
  controls?: Array<ConversationControlRef>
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
  /**
   * Optional flow-level Standard Schema describing the collected values. It
   * infers `TValues`, which types `machine.state.values`, `setValue` paths,
   * `onComplete`, and submit handlers — and it is **enforced at completion**:
   * `completeFlow()` validates the full values against it as part of the
   * completion gate (its issues merge into the completion `ValidationResult`).
   */
  schema?: StandardSchemaV1<TValues>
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
  /**
   * Require human/app approval before this tool executes (F8.1). When set, the
   * turn runners pause and ask through the turn's `onApproval` seam; a denial
   * becomes a readable tool result (never a throw). `complete_flow` is the
   * motivating case — mark it to gate irreversible completion.
   */
  requiresApproval?: boolean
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

/**
 * A custom control definition. Generic over the control's value `TValue`
 * (F6.3): the `schema` drives inference, and the React adapter ties `TValue`
 * through to the control component's props. Registries erase to
 * `OnboardingControlDef<unknown>` — infer at definition, erase at registry.
 */
export type OnboardingControlDef<TValue = unknown> = {
  id: string
  schema?: StandardSchemaV1<TValue>
  tool?: OnboardingToolDef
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

/** Current `PersistSnapshot.version`. Bump on any breaking snapshot-shape change. */
export const PERSIST_SNAPSHOT_VERSION = 1

export type PersistSnapshot = {
  /**
   * Snapshot format version (F7.1). A restore (`options.initialSnapshot`)
   * whose version does not match {@link PERSIST_SNAPSHOT_VERSION} is discarded
   * rather than merged — snapshots are same-shape resume, not a migration.
   */
  version: number
  flowId: string
  stepId: string
  values: Record<string, unknown>
  history: Array<string>
  complete: boolean
  /** Conversation-step transcripts, keyed by step id. */
  chat?: Record<string, Array<OnboardingChatMessage>>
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
  /**
   * Count of currently *visible* steps — a cheap derived value published on
   * every state change so progress UIs never call `getFlowState()` per render
   * (F4.3). Recomputed alongside `stepIndex`.
   */
  totalSteps: number
  stepId: string
  values: Record<string, unknown>
  history: Array<string>
  complete: boolean
  /**
   * `cancelled` is a terminal status set by `machine.cancel()` (F7.6): it fires
   * `onCancel` once and stops further `onSave` calls.
   */
  status: 'ready' | 'submitting' | 'error' | 'cancelled'
  error: string | null
  issues: Array<ValidationIssue>
  /** Conversation-step transcripts, keyed by step id. */
  chat: Record<string, Array<OnboardingChatMessage>>
}
