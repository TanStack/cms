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
