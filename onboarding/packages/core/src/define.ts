import type {
  ControlStepDef,
  ConversationStepDef,
  FormStepDef,
  OnboardingFlowDef,
  OnboardingStepDef,
  OnboardingValues,
  StandardSchemaV1,
} from './types'

/**
 * Validate and return a flow definition. Pass a flow-level `schema`
 * (Standard Schema, e.g. a Zod object) to infer `TValues` and get typed
 * `machine.state.values`, `setValue` paths, `seed`, `onComplete`, and submit
 * handlers. Without a schema, values are `Record<string, unknown>`.
 */
export function defineOnboarding<
  TValues extends OnboardingValues = OnboardingValues,
>(flow: OnboardingFlowDef<TValues>): OnboardingFlowDef<TValues> {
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

type StandardJsonSchemaCarrier = {
  '~standard': {
    jsonSchema?: {
      input: (options: { target: string }) => Record<string, unknown>
    }
  }
}

/** Top-level object keys of a Standard Schema that also implements Standard JSON Schema (Zod 4, Valibot, ArkType). */
function standardSchemaObjectKeys(schema: StandardSchemaV1): Array<string> {
  const jsonSchema = (schema as unknown as StandardJsonSchemaCarrier)[
    '~standard'
  ].jsonSchema
  if (!jsonSchema) return []
  try {
    const json = jsonSchema.input({ target: 'draft-07' })
    const properties = json.properties
    if (properties && typeof properties === 'object') {
      return Object.keys(properties)
    }
  } catch {
    /* schemas without a JSON Schema representation contribute no keys */
  }
  return []
}

/**
 * Value paths the flow definition declares as writable: non-readOnly form
 * field names, control paths, and conversation `collect` object keys. Used to
 * constrain the `set_field` system tool to paths that actually exist.
 */
export function writableFieldPaths(flow: OnboardingFlowDef): Set<string> {
  const paths = new Set<string>()
  for (const step of flow.steps) {
    if (step.type === 'form') {
      for (const field of step.fields) {
        if (!field.readOnly) paths.add(field.name)
      }
    } else if (step.type === 'control') {
      paths.add(step.path ?? step.control)
    } else if (step.collect) {
      for (const key of standardSchemaObjectKeys(step.collect)) {
        paths.add(key)
      }
    }
  }
  return paths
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
