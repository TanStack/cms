import { getControl } from './controls'
import { listNamespaces, visibleSteps } from './define'
import { resolvePersistence } from './persistence'
import { isEmptyValue, validateStandardSchemaSync } from './schema'
import type {
  OnboardingFlowDef,
  OnboardingMachineState,
  OnboardingSeedContext,
  OnboardingStepDef,
  PersistenceAdapter,
  SubmitHandler,
  ValidateOptions,
  ValidationIssue,
  ValidationResult,
} from './types'

export type OnboardingMachineOptions = {
  seedContext?: OnboardingSeedContext
  initialValues?: Record<string, unknown>
  persistence?: PersistenceAdapter | null
  submits?: Record<string, SubmitHandler>
  onComplete?: (values: Record<string, unknown>) => void | Promise<void>
}

export type OnboardingMachine = {
  flow: OnboardingFlowDef
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => OnboardingMachineState
  getServerSnapshot: () => OnboardingMachineState
  /** @deprecated use getSnapshot().values */
  readonly values: Record<string, unknown>
  readonly stepIndex: number
  readonly namespaces: Array<string>
  readonly currentStep: OnboardingStepDef | undefined
  readonly complete: boolean
  setValue: (path: string, value: unknown) => void
  setValues: (patch: Record<string, unknown>) => void
  validate: (options?: ValidateOptions) => ValidationResult
  canAdvance: () => boolean
  next: () => Promise<ValidationResult>
  back: () => void
  goTo: (stepId: string) => void
  skip: () => Promise<ValidationResult>
  completeFlow: () => Promise<ValidationResult>
  getFlowState: () => {
    stepId: string | undefined
    stepIndex: number
    totalSteps: number
    values: Record<string, unknown>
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
        if (field.defaultValue !== undefined)
          values[field.name] = field.defaultValue
        else if (field.required !== false) values[field.name] = ''
      }
    }
  }
  return values
}

function validateStep(
  step: OnboardingStepDef,
  values: Record<string, unknown>,
): Array<ValidationIssue> {
  const issues: Array<ValidationIssue> = []
  if (step.optional) return issues

  if (step.type === 'form') {
    for (const field of step.fields) {
      if (field.readOnly) continue
      const value = values[field.name]
      const required = field.required !== false
      if (required && isEmptyValue(value)) {
        issues.push({
          path: field.name,
          message: `${field.label ?? field.name} is required`,
          namespace: step.namespace,
          stepId: step.id,
        })
        continue
      }
      if (!isEmptyValue(value) && field.schema) {
        for (const issue of validateStandardSchemaSync(
          field.schema,
          value,
          field.name,
        )) {
          issues.push({ ...issue, namespace: step.namespace, stepId: step.id })
        }
      }
    }
  }

  if (step.type === 'control') {
    const path = step.path ?? step.control
    const control = getControl(step.control)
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
      for (const issue of validateStandardSchemaSync(schema, value, path)) {
        issues.push({ ...issue, namespace: step.namespace, stepId: step.id })
      }
    }
  }

  if (step.type === 'conversation' && step.collect) {
    for (const issue of validateStandardSchemaSync(
      step.collect,
      values,
      step.id,
    )) {
      issues.push({ ...issue, namespace: step.namespace, stepId: step.id })
    }
  }

  return issues
}

/**
 * Headless onboarding wizard machine with subscribe/getSnapshot for UI adapters.
 */
export function createOnboardingMachine(
  flow: OnboardingFlowDef,
  options: OnboardingMachineOptions = {},
): OnboardingMachine {
  const seedContext = options.seedContext ?? {}
  const seeded = flow.seed?.(seedContext) ?? {}
  const persistence =
    options.persistence === undefined
      ? resolvePersistence(flow.persistence)
      : options.persistence

  const listeners = new Set<() => void>()
  let state: OnboardingMachineState = {
    stepIndex: 0,
    stepId: flow.steps[0]?.id ?? '',
    values: {
      ...defaultValuesForFlow(flow),
      ...seeded,
      ...options.initialValues,
    },
    history: [],
    complete: false,
    status: 'ready',
    error: null,
    issues: [],
  }

  const restored = persistence?.load(flow.id)
  if (restored && restored.flowId === flow.id) {
    const idx = flow.steps.findIndex((s) => s.id === restored.stepId)
    state = {
      ...state,
      stepIndex: idx >= 0 ? idx : 0,
      stepId: restored.stepId,
      values: { ...state.values, ...restored.values },
      history: restored.history ?? [],
      complete: restored.complete ?? false,
    }
  }

  const serverSnapshot = { ...state, values: { ...state.values } }

  function publish(patch: Partial<OnboardingMachineState>) {
    state = { ...state, ...patch }
    if (patch.values) state = { ...state, values: { ...patch.values } }
    persist()
    for (const listener of listeners) listener()
  }

  function persist() {
    persistence?.save({
      flowId: flow.id,
      stepId: state.stepId,
      values: state.values,
      history: state.history,
      complete: state.complete,
    })
  }

  function activeSteps() {
    return visibleSteps(flow, state.values, seedContext)
  }

  function syncStepId(index: number) {
    const steps = activeSteps()
    const step = steps[index] ?? flow.steps[index]
    return {
      stepIndex: index,
      stepId: step?.id ?? '',
    }
  }

  function current(): OnboardingStepDef | undefined {
    return (
      activeSteps()[state.stepIndex] ??
      flow.steps.find((s) => s.id === state.stepId) ??
      flow.steps[state.stepIndex]
    )
  }

  function runValidate(
    validateOptions: ValidateOptions = {},
  ): ValidationResult {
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
      issues.push(...validateStep(step, state.values))
    }
    publish({ issues })
    return { ok: issues.length === 0, issues }
  }

  async function runSubmit(step: OnboardingStepDef) {
    if (step.type !== 'form' || !step.submit) return
    const handler = options.submits?.[step.submit]
    if (!handler || typeof handler !== 'function') {
      throw new Error(`No submit handler registered for "${step.submit}"`)
    }
    publish({ status: 'submitting', error: null })
    try {
      await handler(state.values, { step, flow })
      publish({ status: 'ready' })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Submit failed'
      publish({ status: 'error', error: message })
      throw error
    }
  }

  const api: OnboardingMachine = {
    flow,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => state,
    getServerSnapshot: () => serverSnapshot,
    get values() {
      return state.values
    },
    get stepIndex() {
      return state.stepIndex
    },
    get namespaces() {
      return listNamespaces(flow)
    },
    get currentStep() {
      return current()
    },
    get complete() {
      return state.complete
    },
    setValue(path, value) {
      publish({ values: { ...state.values, [path]: value } })
    },
    setValues(patch) {
      publish({ values: { ...state.values, ...patch } })
    },
    validate: runValidate,
    canAdvance() {
      const step = current()
      if (!step) return false
      return validateStep(step, state.values).length === 0
    },
    async next() {
      const step = current()
      if (!step) return { ok: false, issues: [] }
      const result = runValidate({ currentStep: true })
      if (!result.ok) return result
      await runSubmit(step)
      const steps = activeSteps()
      if (state.stepIndex >= steps.length - 1) {
        return api.completeFlow()
      }
      publish({
        history: [...state.history, step.id],
        ...syncStepId(state.stepIndex + 1),
        issues: [],
        error: null,
      })
      return { ok: true, issues: [] }
    },
    back() {
      if (!state.history.length) return
      const history = [...state.history]
      const prevId = history.pop()!
      const steps = activeSteps()
      const index = steps.findIndex((s) => s.id === prevId)
      publish({
        history,
        stepIndex: index >= 0 ? index : Math.max(0, state.stepIndex - 1),
        stepId: prevId,
        complete: false,
        issues: [],
        error: null,
      })
    },
    goTo(stepId) {
      const steps = activeSteps()
      const index = steps.findIndex((s) => s.id === stepId)
      if (index === -1) throw new Error(`Unknown or hidden step: ${stepId}`)
      const history = steps.slice(0, index).map((s) => s.id)
      publish({
        history,
        stepIndex: index,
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
      const steps = activeSteps()
      if (state.stepIndex >= steps.length - 1) {
        return api.completeFlow()
      }
      publish({
        history: [...state.history, step.id],
        ...syncStepId(state.stepIndex + 1),
        issues: [],
      })
      return { ok: true, issues: [] }
    },
    async completeFlow() {
      const result = runValidate()
      if (!result.ok) return result
      publish({ status: 'submitting', error: null })
      try {
        await options.onComplete?.(state.values)
        publish({ complete: true, status: 'ready', issues: [] })
        return { ok: true, issues: [] }
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Could not complete onboarding'
        publish({ status: 'error', error: message })
        return {
          ok: false,
          issues: [{ path: '', message }],
        }
      }
    },
    getFlowState() {
      const step = current()
      const requiredNext: Array<string> = []
      if (step) {
        for (const issue of validateStep(step, state.values)) {
          requiredNext.push(issue.path)
        }
      }
      return {
        stepId: step?.id,
        stepIndex: state.stepIndex,
        totalSteps: activeSteps().length,
        values: { ...state.values },
        complete: state.complete,
        namespaces: listNamespaces(flow),
        requiredNext,
      }
    },
    reset() {
      persistence?.clear(flow.id)
      publish({
        ...syncStepId(0),
        values: {
          ...defaultValuesForFlow(flow),
          ...seeded,
          ...options.initialValues,
        },
        history: [],
        complete: false,
        status: 'ready',
        error: null,
        issues: [],
      })
    },
  }

  return api
}

export type { SubmitHandler }
