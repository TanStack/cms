import { Store } from '@tanstack/store'
import { listNamespaces, visibleSteps } from './define'
import {
  defaultFieldValue,
  fieldValidationSchema,
  isEmptyValue,
  validateStandardSchema,
} from './schema'
import { PERSIST_SNAPSHOT_VERSION } from './types'
import type {
  OnboardingChatMessage,
  OnboardingContext,
  OnboardingControlDef,
  OnboardingFlowDef,
  OnboardingMachineState,
  OnboardingStepDef,
  OnboardingToolDef,
  OnboardingValues,
  PersistSnapshot,
  SubmitHandler,
  ValidateOptions,
  ValidationIssue,
  ValidationResult,
} from './types'

/** Dev-only guard for discard/mismatch warnings (no-op in production builds). */
const isDev =
  typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production'

/**
 * System tool names reserved by `@tanstack/onboarding-ai`. Mirrored here (core
 * must not depend on the ai package) so construction can reject app tools that
 * collide with them — keep in sync with `ONBOARDING_SYSTEM_TOOLS`.
 */
const SYSTEM_TOOL_NAMES: ReadonlyArray<string> = [
  'get_flow_state',
  'set_field',
  'validate',
  'advance_step',
  'go_back',
  'skip_optional_step',
  'complete_flow',
]

export type OnboardingMachineOptions<
  TValues extends OnboardingValues = OnboardingValues,
> = {
  /**
   * App context handed to each step's `when` predicate (signed-in user,
   * profile, feature flags, …). Does not seed values — use `initialValues`.
   */
  context?: OnboardingContext
  initialValues?: Partial<TValues>
  /**
   * Restore from a previously saved snapshot (F7.4). The app fetches it however
   * it likes (server, storage, …) and hands it in at construction. A supplied
   * snapshot **supersedes `initialValues`** (the F2.5 rule, extended). It is
   * discarded — with a dev warning — when its `version` does not match
   * {@link PERSIST_SNAPSHOT_VERSION} (F7.1): snapshots are same-shape resume,
   * not a migration mechanism.
   */
  initialSnapshot?: PersistSnapshot | null
  /**
   * Fired whenever the persistable snapshot changes (F7.5), **coalesced** via
   * microtask batching: a burst of synchronous changes produces one call with
   * the latest snapshot. The app owns where the snapshot is stored. No call is
   * made after `cancel()`.
   */
  onSave?: (snapshot: PersistSnapshot) => void
  /** Fired once by `machine.cancel()` with the final snapshot (F7.6). */
  onCancel?: (snapshot: PersistSnapshot) => void
  /**
   * Custom controls available to this machine. Instance-scoped — there is no
   * global registry. A control's `tool` is made available as an app tool too.
   */
  controls?: Array<OnboardingControlDef>
  /** App tools available to this machine (in addition to control tools). */
  tools?: Array<OnboardingToolDef>
  submits?: Record<string, SubmitHandler<TValues>>
  onComplete?: (values: TValues) => void | Promise<void>
}

export type OnboardingMachine<
  TValues extends OnboardingValues = OnboardingValues,
> = {
  flow: OnboardingFlowDef<TValues>
  /**
   * Reactive machine state — subscribe directly or via
   * `useStore(machine.store)`. Untyped (`Record<string, unknown>` values);
   * use `machine.state` for values typed by the flow-level schema.
   */
  store: Store<OnboardingMachineState>
  /** Current machine state (shortcut for `store.state`), values typed by the flow schema. */
  readonly state: Omit<OnboardingMachineState, 'values'> & { values: TValues }
  readonly stepIndex: number
  readonly namespaces: Array<string>
  readonly currentStep: OnboardingStepDef | undefined
  readonly complete: boolean
  getControl: (id: string) => OnboardingControlDef | undefined
  listControls: () => Array<OnboardingControlDef>
  getTool: (name: string) => OnboardingToolDef | undefined
  listTools: () => Array<OnboardingToolDef>
  // Method syntax (not arrow-property syntax) is deliberate: method parameters
  // are checked bivariantly, so machines typed by a flow schema stay assignable
  // where an untyped OnboardingMachine is expected.
  // oxlint-disable-next-line typescript/method-signature-style
  setValue<TPath extends Extract<keyof TValues, string>>(
    path: TPath,
    value: TValues[TPath],
  ): void
  // oxlint-disable-next-line typescript/method-signature-style
  setValues(patch: Partial<TValues>): void
  /** Conversation transcript for a step (empty array when none). */
  getChatHistory: (stepId: string) => Array<OnboardingChatMessage>
  /** Replace the conversation transcript for a step (persisted with the snapshot). */
  setChatHistory: (
    stepId: string,
    messages: Array<OnboardingChatMessage>,
  ) => void
  /**
   * Validate the flow (or a namespace / the current step). Async: awaits any
   * async Standard Schemas. Use `canAdvance()` for a sync fast-path.
   */
  validate: (options?: ValidateOptions) => Promise<ValidationResult>
  /**
   * Sync fast-path: true when the current step has no synchronous issues.
   * Async schemas are not awaited here — `next()` runs the full async
   * validation and is authoritative.
   */
  canAdvance: () => boolean
  /**
   * Validate the current step and advance. `skipStepValidation` is an
   * adapter-facing escape hatch: the React Form adapter passes it after its own
   * `handleSubmit` already validated the step, so the machine does not
   * re-validate what Form just validated. Headless / AI callers never pass it;
   * the headless contract (validate-then-advance) is unchanged.
   */
  // oxlint-disable-next-line typescript/method-signature-style
  next(options?: { skipStepValidation?: boolean }): Promise<ValidationResult>
  /** Go back one visible step. Reports whether it moved and to where. */
  back: () => { moved: boolean; stepId: string | undefined }
  /**
   * Jump to a visible step. The current step is pushed onto the history stack
   * (real history is preserved), so `back()` returns to where you jumped from.
   */
  goTo: (stepId: string) => void
  skip: () => Promise<ValidationResult>
  completeFlow: () => Promise<ValidationResult>
  /**
   * Cancel the flow (F7.6): marks it `cancelled`, fires `onCancel` once with
   * the final snapshot, and stops further `onSave` calls. Idempotent — a
   * second call is a no-op. Distinct from `reset()` (start-over).
   */
  cancel: () => void
  getFlowState: () => {
    stepId: string | undefined
    stepIndex: number
    totalSteps: number
    values: TValues
    complete: boolean
    namespaces: Array<string>
    requiredNext: Array<string>
  }
  reset: () => void
}

function defaultValuesForFlow(
  flow: OnboardingFlowDef,
): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const step of flow.steps) {
    if (step.type === 'form') {
      for (const field of step.fields) {
        // Seed a controlled initial value for every form field (independent of
        // `required`, which no longer drives core logic — F3.2).
        const fallback = defaultFieldValue(field)
        if (fallback !== undefined) values[field.name] = fallback
      }
    }
  }
  return values
}

type StepIssues = {
  issues: Array<ValidationIssue>
  pending: Array<Promise<Array<ValidationIssue>>>
}

/**
 * Collect a step's validation issues. Sync schema results land in `issues`;
 * async Standard Schemas land in `pending` so callers choose between the sync
 * fast-path (ignore pending) and full async validation (await pending).
 */
function collectStepIssues(
  step: OnboardingStepDef,
  values: Record<string, unknown>,
  controls: ReadonlyMap<string, OnboardingControlDef>,
): StepIssues {
  const issues: Array<ValidationIssue> = []
  const pending: Array<Promise<Array<ValidationIssue>>> = []
  if (step.optional) return { issues, pending }

  const tag = (list: Array<ValidationIssue>) =>
    list.map((issue) => ({
      ...issue,
      namespace: step.namespace,
      stepId: step.id,
    }))
  const add = (
    result: Array<ValidationIssue> | Promise<Array<ValidationIssue>>,
  ) => {
    if (result instanceof Promise) pending.push(result.then(tag))
    else issues.push(...tag(result))
  }

  if (step.type === 'form') {
    for (const field of step.fields) {
      const schema = fieldValidationSchema(field)
      if (!schema) continue
      add(validateStandardSchema(schema, values[field.name], field.name))
    }
    if (step.schema) {
      add(validateStandardSchema(step.schema, values, ''))
    }
  }

  if (step.type === 'control') {
    const path = step.path ?? step.control
    const control = controls.get(step.control)
    const schema = step.schema ?? control?.schema
    const value = values[path]
    if (isEmptyValue(value)) {
      issues.push({
        path,
        message: `${path} is required`,
        namespace: step.namespace,
        stepId: step.id,
      })
    } else if (schema) {
      add(validateStandardSchema(schema, value, path))
    }
  }

  if (step.type === 'conversation' && step.collect) {
    add(validateStandardSchema(step.collect, values, step.id))
  }

  return { issues, pending }
}

/** Sync fast-path — synchronous issues only (async schemas are skipped). */
function validateStepSync(
  step: OnboardingStepDef,
  values: Record<string, unknown>,
  controls: ReadonlyMap<string, OnboardingControlDef>,
): Array<ValidationIssue> {
  return collectStepIssues(step, values, controls).issues
}

/** Full validation — awaits async Standard Schemas too. */
async function validateStepAll(
  step: OnboardingStepDef,
  values: Record<string, unknown>,
  controls: ReadonlyMap<string, OnboardingControlDef>,
): Promise<Array<ValidationIssue>> {
  const { issues, pending } = collectStepIssues(step, values, controls)
  if (pending.length) {
    for (const chunk of await Promise.all(pending)) {
      issues.push(...chunk)
    }
  }
  return issues
}

/**
 * Headless onboarding wizard machine backed by a `@tanstack/store` Store.
 * `TValues` is inferred from the flow-level `schema` (defaults to
 * `Record<string, unknown>` for untyped flows).
 */
export function createOnboardingMachine<
  TValues extends OnboardingValues = OnboardingValues,
>(
  flow: OnboardingFlowDef<TValues>,
  options: OnboardingMachineOptions<NoInfer<TValues>> = {},
): OnboardingMachine<TValues> {
  const context = options.context ?? {}

  const controls = new Map<string, OnboardingControlDef>()
  const tools = new Map<string, OnboardingToolDef>()
  const registerTool = (tool: OnboardingToolDef, source: string) => {
    if (!tool.name) throw new Error(`${source}: tool name is required`)
    if (SYSTEM_TOOL_NAMES.includes(tool.name)) {
      throw new Error(
        `${source}: tool "${tool.name}" collides with a built-in system tool name`,
      )
    }
    if (tools.has(tool.name)) {
      throw new Error(`${source}: duplicate tool name "${tool.name}"`)
    }
    tools.set(tool.name, tool)
  }
  for (const control of options.controls ?? []) {
    if (!control.id) throw new Error('controls: control id is required')
    if (controls.has(control.id)) {
      throw new Error(`controls: duplicate control id "${control.id}"`)
    }
    controls.set(control.id, control)
    if (control.tool) registerTool(control.tool, `controls["${control.id}"]`)
  }
  for (const tool of options.tools ?? []) {
    registerTool(tool, 'tools')
  }

  // Construction cross-checks (F2.1): every submit / control / tool name a step
  // references must resolve to a registration, or construction throws naming
  // the step id and the missing registration — the guaranteed floor where
  // TypeScript can't express it.
  const submitNames = options.submits ?? {}
  const knownToolNames = new Set<string>([
    ...SYSTEM_TOOL_NAMES,
    ...tools.keys(),
  ])
  for (const step of flow.steps) {
    if (step.type === 'form' && step.submit && !(step.submit in submitNames)) {
      throw new Error(
        `createOnboardingMachine: step "${step.id}" references submit handler "${step.submit}" but no such handler is registered`,
      )
    }
    if (step.type === 'control' && !controls.has(step.control)) {
      throw new Error(
        `createOnboardingMachine: step "${step.id}" references control "${step.control}" but no such control is registered`,
      )
    }
    if (step.type === 'conversation') {
      for (const ref of step.controls ?? []) {
        const controlId = typeof ref === 'string' ? ref : ref.control
        if (!controls.has(controlId)) {
          throw new Error(
            `createOnboardingMachine: step "${step.id}" references control "${controlId}" but no such control is registered`,
          )
        }
      }
      for (const toolName of step.tools ?? []) {
        if (!knownToolNames.has(toolName)) {
          throw new Error(
            `createOnboardingMachine: step "${step.id}" references tool "${toolName}" but no such tool is registered`,
          )
        }
      }
    }
  }

  // Field paths excluded from persistence snapshots (C3): password fields
  // default to non-persisted; `persist` on the field def overrides either way.
  const nonPersistedPaths = new Set<string>()
  for (const step of flow.steps) {
    if (step.type !== 'form') continue
    for (const field of step.fields) {
      const shouldPersist = field.persist ?? field.inputType !== 'password'
      if (!shouldPersist) nonPersistedPaths.add(field.name)
    }
  }

  const flowOrder = new Map(flow.steps.map((step, index) => [step.id, index]))

  function stepsFor(values: Record<string, unknown>) {
    return visibleSteps(flow, values, context)
  }

  /**
   * Index of `stepId` within the visible steps. When the step is hidden (its
   * own `when` turned false) the index clamps to the nearest visible position
   * so progress display stays sensible. `stepId` remains the source of truth.
   */
  function indexOfStep(
    stepId: string,
    steps: Array<OnboardingStepDef>,
  ): number {
    const index = steps.findIndex((s) => s.id === stepId)
    if (index >= 0) return index
    const order = flowOrder.get(stepId)
    if (order === undefined) return 0
    let before = 0
    for (const step of steps) {
      if ((flowOrder.get(step.id) ?? Number.POSITIVE_INFINITY) < order) {
        before += 1
      }
    }
    return Math.min(before, Math.max(steps.length - 1, 0))
  }

  /** First visible step after `stepId` in flow order (undefined when last). */
  function nextVisibleStep(
    stepId: string,
    steps: Array<OnboardingStepDef>,
  ): OnboardingStepDef | undefined {
    const index = steps.findIndex((s) => s.id === stepId)
    if (index >= 0) return steps[index + 1]
    const order = flowOrder.get(stepId)
    if (order === undefined) return steps[0]
    return steps.find(
      (step) => (flowOrder.get(step.id) ?? Number.NEGATIVE_INFINITY) > order,
    )
  }

  const initialValues = {
    ...defaultValuesForFlow(flow),
    ...options.initialValues,
  }
  let initialState: OnboardingMachineState = {
    stepIndex: 0,
    totalSteps: stepsFor(initialValues).length,
    stepId: (stepsFor(initialValues)[0] ?? flow.steps[0])?.id ?? '',
    values: initialValues,
    history: [],
    complete: false,
    status: 'ready',
    error: null,
    issues: [],
    chat: {},
  }

  // F7.4: restore from an app-supplied snapshot (supersedes initialValues).
  // F7.1: discard a version-mismatched snapshot rather than merging a stale
  // shape (dev warning); it is same-shape resume, not a migration.
  const restored = options.initialSnapshot
  if (restored) {
    if (restored.version !== PERSIST_SNAPSHOT_VERSION) {
      if (isDev) {
        console.warn(
          `[onboarding] discarding snapshot for "${flow.id}": version ${restored.version} does not match the current snapshot version ${PERSIST_SNAPSHOT_VERSION}. Snapshots are same-shape resume, not a migration mechanism.`,
        )
      }
    } else if (restored.flowId === flow.id) {
      // Restore by stepId — the index is derived against the visible steps for
      // the restored values, never against raw flow.steps (C2).
      const values = { ...initialState.values, ...restored.values }
      initialState = {
        ...initialState,
        stepId: restored.stepId || initialState.stepId,
        values,
        history: restored.history ?? [],
        complete: restored.complete ?? false,
        chat: restored.chat ?? {},
      }
    }
  }
  const initialSteps = stepsFor(initialState.values)
  initialState.stepIndex = indexOfStep(initialState.stepId, initialSteps)
  initialState.totalSteps = initialSteps.length

  const store = new Store<OnboardingMachineState>(initialState)

  function publish(patch: Partial<OnboardingMachineState>) {
    store.setState((prev) => {
      const next = { ...prev, ...patch }
      if (patch.values) next.values = { ...patch.values }
      // stepId is the single source of truth — the index is always re-derived
      // so `when`-gated visibility changes can never retarget the step (C1).
      const steps = stepsFor(next.values)
      next.stepIndex = indexOfStep(next.stepId, steps)
      next.totalSteps = steps.length
      return next
    })
    scheduleSave()
  }

  function persistableValues(
    values: Record<string, unknown>,
  ): Record<string, unknown> {
    if (!nonPersistedPaths.size) return values
    const out = { ...values }
    for (const path of nonPersistedPaths) delete out[path]
    return out
  }

  /** The persistable snapshot — passwords / `persist: false` stripped (F2.4). */
  function snapshot(): PersistSnapshot {
    return {
      version: PERSIST_SNAPSHOT_VERSION,
      flowId: flow.id,
      stepId: store.state.stepId,
      values: persistableValues(store.state.values),
      history: store.state.history,
      complete: store.state.complete,
      chat: store.state.chat,
    }
  }

  // F7.5: coalesce onSave to one microtask-batched call carrying the latest
  // snapshot. No saves fire once the flow is cancelled (F7.6).
  let saveScheduled = false
  function scheduleSave() {
    if (!options.onSave || saveScheduled) return
    if (store.state.status === 'cancelled') return
    saveScheduled = true
    queueMicrotask(() => {
      saveScheduled = false
      if (store.state.status === 'cancelled') return
      options.onSave?.(snapshot())
    })
  }

  function activeSteps() {
    return stepsFor(store.state.values)
  }

  function current(): OnboardingStepDef | undefined {
    const steps = activeSteps()
    return (
      steps.find((s) => s.id === store.state.stepId) ??
      flow.steps.find((s) => s.id === store.state.stepId) ??
      steps[0]
    )
  }

  async function runValidate(
    validateOptions: ValidateOptions = {},
  ): Promise<ValidationResult> {
    let steps: Array<OnboardingStepDef>
    if (validateOptions.currentStep) {
      const step = current()
      steps = step ? [step] : []
    } else if (validateOptions.namespace) {
      const wanted = new Set(
        Array.isArray(validateOptions.namespace)
          ? validateOptions.namespace
          : [validateOptions.namespace],
      )
      steps = activeSteps().filter(
        (step) => step.namespace != null && wanted.has(step.namespace),
      )
    } else {
      steps = activeSteps()
    }

    const issues: Array<ValidationIssue> = []
    for (const step of steps) {
      issues.push(
        ...(await validateStepAll(step, store.state.values, controls)),
      )
    }
    publish({ issues })
    return { ok: issues.length === 0, issues }
  }

  /**
   * Run a form step's submit handler. Per the A3 proposal, a throwing app
   * submit handler becomes a result + `state.error` — `next()` does not reject
   * because the app's handler threw.
   */
  async function runSubmit(
    step: OnboardingStepDef,
  ): Promise<{ ok: boolean; message?: string }> {
    if (step.type !== 'form' || !step.submit) return { ok: true }
    const handler = options.submits?.[step.submit]
    if (!handler || typeof handler !== 'function') {
      // Unreachable after the construction check, but still a real message.
      const message = `No submit handler registered for "${step.submit}"`
      publish({ status: 'error', error: message })
      return { ok: false, message }
    }
    publish({ status: 'submitting', error: null })
    try {
      await handler(store.state.values as TValues, { step, flow })
      publish({ status: 'ready' })
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Submit failed'
      publish({ status: 'error', error: message })
      return { ok: false, message }
    }
  }

  /** F3.1: validate the flow-level schema against the full values object. */
  async function validateFlowSchema(): Promise<Array<ValidationIssue>> {
    if (!flow.schema) return []
    const result = validateStandardSchema(flow.schema, store.state.values, '')
    return result instanceof Promise ? await result : result
  }

  /**
   * The completion gate: validate the whole flow and the flow-level schema,
   * then run `onComplete`. `skipStepId` omits one step from the per-step pass —
   * `next()` passes the step it just validated so the completion gate never
   * re-validates it (A2 / F2.3). Direct `completeFlow()` skips nothing.
   */
  async function runCompletion(skipStepId?: string): Promise<ValidationResult> {
    const steps = activeSteps().filter((step) => step.id !== skipStepId)
    const issues: Array<ValidationIssue> = []
    for (const step of steps) {
      issues.push(
        ...(await validateStepAll(step, store.state.values, controls)),
      )
    }
    issues.push(...(await validateFlowSchema()))
    publish({ issues })
    if (issues.length) return { ok: false, issues }
    publish({ status: 'submitting', error: null })
    try {
      await options.onComplete?.(store.state.values as TValues)
      publish({ complete: true, status: 'ready', issues: [] })
      return { ok: true, issues: [] }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not complete onboarding'
      publish({ status: 'error', error: message })
      return { ok: false, issues: [{ path: '', message }] }
    }
  }

  const api: OnboardingMachine<TValues> = {
    flow,
    store,
    get state() {
      return store.state as OnboardingMachine<TValues>['state']
    },
    get stepIndex() {
      return store.state.stepIndex
    },
    get namespaces() {
      return listNamespaces(flow)
    },
    get currentStep() {
      return current()
    },
    get complete() {
      return store.state.complete
    },
    getControl: (id) => controls.get(id),
    listControls: () => [...controls.values()],
    getTool: (name) => tools.get(name),
    listTools: () => [...tools.values()],
    setValue(path, value) {
      publish({ values: { ...store.state.values, [path]: value } })
    },
    setValues(patch) {
      publish({ values: { ...store.state.values, ...patch } })
    },
    getChatHistory(stepId) {
      return store.state.chat[stepId] ?? []
    },
    setChatHistory(stepId, messages) {
      publish({ chat: { ...store.state.chat, [stepId]: [...messages] } })
    },
    validate: runValidate,
    canAdvance() {
      const step = current()
      if (!step) return false
      return validateStepSync(step, store.state.values, controls).length === 0
    },
    async next(options: { skipStepValidation?: boolean } = {}) {
      const step = current()
      if (!step) {
        // F2.7: failures always carry a message.
        const issues: Array<ValidationIssue> = [
          { path: '', message: 'No current step to advance from' },
        ]
        publish({ issues })
        return { ok: false, issues }
      }
      if (!options.skipStepValidation) {
        const result = await runValidate({ currentStep: true })
        if (!result.ok) return result
      }
      const submit = await runSubmit(step)
      if (!submit.ok) {
        return {
          ok: false,
          issues: [
            { path: step.id, message: submit.message ?? 'Submit failed' },
          ],
        }
      }
      const target = nextVisibleStep(step.id, activeSteps())
      if (!target) {
        // Completion gate; skip re-validating the step we (or Form) just did.
        return runCompletion(step.id)
      }
      publish({
        history: [...store.state.history, step.id],
        stepId: target.id,
        issues: [],
        error: null,
      })
      return { ok: true, issues: [] }
    },
    back() {
      // Pop history ids until one that is currently visible — steps hidden by
      // later answers are skipped rather than landed on.
      const visibleIds = new Set(activeSteps().map((s) => s.id))
      const history = [...store.state.history]
      let prevId: string | undefined
      while (history.length) {
        const candidate = history.pop()!
        if (visibleIds.has(candidate)) {
          prevId = candidate
          break
        }
      }
      if (!prevId) return { moved: false, stepId: store.state.stepId }
      publish({
        history,
        stepId: prevId,
        complete: false,
        issues: [],
        error: null,
      })
      return { moved: true, stepId: prevId }
    },
    goTo(stepId) {
      const steps = activeSteps()
      const target = steps.find((s) => s.id === stepId)
      if (!target) throw new Error(`Unknown or hidden step: ${stepId}`)
      if (stepId === store.state.stepId) return
      // Preserve real history: push the step we are leaving so back() returns
      // to it (no fabricated "every step before the target" trail — C7).
      const currentId = store.state.stepId
      publish({
        history: currentId
          ? [...store.state.history, currentId]
          : [...store.state.history],
        stepId,
        complete: false,
        issues: [],
      })
    },
    async skip() {
      const step = current()
      if (!step?.optional) {
        return {
          ok: false,
          issues: [
            {
              path: step?.id ?? '',
              message: 'Current step is not optional',
              stepId: step?.id,
            },
          ],
        }
      }
      const target = nextVisibleStep(step.id, activeSteps())
      if (!target) {
        return api.completeFlow()
      }
      publish({
        history: [...store.state.history, step.id],
        stepId: target.id,
        issues: [],
      })
      return { ok: true, issues: [] }
    },
    async completeFlow() {
      return runCompletion()
    },
    cancel() {
      // Idempotent — a second cancel is a no-op (F7.6).
      if (store.state.status === 'cancelled') return
      publish({ status: 'cancelled' })
      // Fire onCancel exactly once with the final snapshot; scheduleSave is now
      // suppressed (status === 'cancelled'), so no onSave follows.
      options.onCancel?.(snapshot())
    },
    getFlowState() {
      const step = current()
      // F2.4: `requiredNext` is a sync-only read — paths with synchronous
      // issues under the current step's schemas (async schemas are not awaited
      // here; they surface through the async `validate()` paths).
      const requiredNext: Array<string> = []
      if (step) {
        for (const issue of validateStepSync(
          step,
          store.state.values,
          controls,
        )) {
          requiredNext.push(issue.path)
        }
      }
      return {
        stepId: step?.id,
        stepIndex: store.state.stepIndex,
        totalSteps: activeSteps().length,
        // F2.4: redact non-persisted values (passwords, `persist: false`) so
        // they never reach the AI `get_flow_state` result.
        values: { ...persistableValues(store.state.values) } as TValues,
        complete: store.state.complete,
        namespaces: listNamespaces(flow),
        requiredNext,
      }
    },
    reset() {
      // No storage to clear — core stores nothing (F7.6). Publishing the fresh
      // state fires a coalesced onSave so the app can overwrite its snapshot.
      const values = {
        ...defaultValuesForFlow(flow),
        ...options.initialValues,
      }
      publish({
        stepId: (stepsFor(values)[0] ?? flow.steps[0])?.id ?? '',
        values,
        history: [],
        complete: false,
        status: 'ready',
        error: null,
        issues: [],
        chat: {},
      })
    },
  }

  return api
}

export type { SubmitHandler }
