import type {
  ControlStepDef,
  ConversationStepDef,
  FormStepDef,
  OnboardingFlowDef,
  OnboardingStepDef,
} from './types'

export function defineOnboarding(flow: OnboardingFlowDef): OnboardingFlowDef {
  if (!flow.id) throw new Error('defineOnboarding: id is required')
  if (!flow.steps?.length)
    throw new Error('defineOnboarding: at least one step is required')
  const ids = new Set<string>()
  for (const step of flow.steps) {
    if (ids.has(step.id))
      throw new Error(`defineOnboarding: duplicate step id "${step.id}"`)
    ids.add(step.id)
  }
  return flow
}

export function formStep(
  def: Omit<FormStepDef, 'type'> & { type?: 'form' },
): FormStepDef {
  return { ...def, type: 'form' }
}

export function controlStep(
  def: Omit<ControlStepDef, 'type'> & { type?: 'control' },
): ControlStepDef {
  return { ...def, type: 'control' }
}

export function conversationStep(
  def: Omit<ConversationStepDef, 'type'> & { type?: 'conversation' },
): ConversationStepDef {
  return { ...def, type: 'conversation' }
}

/** Merge canned section flows into one custom flow (namespaces preserved). */
export function mergeOnboardingFlows(
  id: string,
  flows: Array<OnboardingFlowDef>,
  options: {
    kind?: OnboardingFlowDef['kind']
    persistence?: OnboardingFlowDef['persistence']
  } = {},
): OnboardingFlowDef {
  const steps = flows.flatMap((flow) => flow.steps)
  const seeders = flows.map((flow) => flow.seed).filter(Boolean)
  return defineOnboarding({
    id,
    kind: options.kind ?? 'custom',
    persistence: options.persistence,
    seed: seeders.length
      ? (ctx) => Object.assign({}, ...seeders.map((seed) => seed!(ctx)))
      : undefined,
    systemPrompt: {
      prepend: flows
        .map((f) => f.systemPrompt?.prepend)
        .filter(Boolean)
        .join('\n\n'),
      append: flows
        .map((f) => f.systemPrompt?.append)
        .filter(Boolean)
        .join('\n\n'),
    },
    steps,
  })
}

export function listNamespaces(flow: OnboardingFlowDef): Array<string> {
  const set = new Set<string>()
  for (const step of flow.steps) {
    if (step.namespace) set.add(step.namespace)
  }
  return [...set]
}

export function stepsInNamespace(
  flow: OnboardingFlowDef,
  namespace: string | Array<string>,
): Array<OnboardingStepDef> {
  const wanted = new Set(Array.isArray(namespace) ? namespace : [namespace])
  return flow.steps.filter(
    (step) => step.namespace != null && wanted.has(step.namespace),
  )
}

export function visibleSteps(
  flow: OnboardingFlowDef,
  values: Record<string, unknown>,
  seed: Record<string, unknown> = {},
): Array<OnboardingStepDef> {
  return flow.steps.filter((step) =>
    step.when ? step.when({ values, seed }) : true,
  )
}
