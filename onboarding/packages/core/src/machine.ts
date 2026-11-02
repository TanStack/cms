import { listNamespaces, stepsInNamespace } from './define'
import type {
  OnboardingFlowDef,
  OnboardingSeedContext,
  ValidateOptions,
  ValidationIssue,
  ValidationResult,
} from './types'

export type OnboardingMachine = {
  flow: OnboardingFlowDef
  stepIndex: number
  values: Record<string, unknown>
  namespaces: Array<string>
  currentStep: OnboardingFlowDef['steps'][number] | undefined
  next: () => void
  back: () => void
  goTo: (stepId: string) => void
  setValue: (path: string, value: unknown) => void
  /**
   * Validate the whole flow by default.
   * Pass `namespace` to limit to canned section(s).
   */
  validate: (options?: ValidateOptions) => ValidationResult
}

/**
 * Minimal wizard machine stub — Form wiring, persistence, and real schema
 * validation land in follow-up spikes.
 */
export function createOnboardingMachine(
  flow: OnboardingFlowDef,
  options: {
    seedContext?: OnboardingSeedContext
    initialValues?: Record<string, unknown>
  } = {},
): OnboardingMachine {
  const seeded = flow.seed?.(options.seedContext ?? {}) ?? {}
  const state = {
    stepIndex: 0,
    values: { ...seeded, ...options.initialValues },
  }

  const api: OnboardingMachine = {
    flow,
    get stepIndex() {
      return state.stepIndex
    },
    get values() {
      return state.values
    },
    get namespaces() {
      return listNamespaces(flow)
    },
    get currentStep() {
      return flow.steps[state.stepIndex]
    },
    next() {
      if (state.stepIndex < flow.steps.length - 1) state.stepIndex += 1
    },
    back() {
      if (state.stepIndex > 0) state.stepIndex -= 1
    },
    goTo(stepId: string) {
      const index = flow.steps.findIndex((step) => step.id === stepId)
      if (index === -1) throw new Error(`Unknown step: ${stepId}`)
      state.stepIndex = index
    },
    setValue(path: string, value: unknown) {
      state.values[path] = value
    },
    validate(validateOptions: ValidateOptions = {}): ValidationResult {
      const steps = validateOptions.namespace
        ? stepsInNamespace(flow, validateOptions.namespace)
        : flow.steps
      const issues: Array<ValidationIssue> = []
      for (const step of steps) {
        if (step.type === 'form') {
          for (const field of step.fields) {
            if (field.readOnly) continue
            const value = state.values[field.name]
            if (value === undefined || value === null || value === '') {
              issues.push({
                path: field.name,
                message: `${field.label ?? field.name} is required`,
                namespace: step.namespace,
              })
            }
          }
        }
      }
      return { ok: issues.length === 0, issues }
    },
  }

  return api
}
