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
 * `machine.state.values`, `setValue` paths, `onComplete`, and submit handlers.
 * Without a schema, values are `Record<string, unknown>`.
 *
 * Structural checks (F1.1) — everything the flow alone knows, enforced here so
 * every builder (and `mergeOnboardingFlows`, which routes through this) throws
 * on the same mistakes:
 * - empty step ids, form field names, or control names;
 * - duplicate step ids;
 * - duplicate value paths across the whole flow — form field names *and*
 *   control-step paths (naming both steps), so a control `path` colliding with
 *   a form field name throws like any other duplicate (8e / F9.4f);
 * - `select` fields without `options`.
 */
export function defineOnboarding<
  TValues extends OnboardingValues = OnboardingValues,
>(flow: OnboardingFlowDef<TValues>): OnboardingFlowDef<TValues> {
  if (!flow.id) throw new Error('defineOnboarding: id is required')
  if (!flow.steps?.length)
    throw new Error('defineOnboarding: at least one step is required')
  const ids = new Set<string>()
  // Value path -> step id that first declared it, for a naming-both-steps error.
  const pathOwners = new Map<string, string>()
  const claimPath = (path: string, stepId: string) => {
    const owner = pathOwners.get(path)
    if (owner)
      throw new Error(
        `defineOnboarding: duplicate field path "${path}" in steps "${owner}" and "${stepId}"`,
      )
    pathOwners.set(path, stepId)
  }
  for (const step of flow.steps) {
    if (!step.id) throw new Error('defineOnboarding: step id is required')
    if (ids.has(step.id))
      throw new Error(`defineOnboarding: duplicate step id "${step.id}"`)
    ids.add(step.id)

    if (step.type === 'form') {
      for (const field of step.fields) {
        if (!field.name)
          throw new Error(
            `defineOnboarding: field name is required (step "${step.id}")`,
          )
        if (field.inputType === 'select' && !field.options?.length)
          throw new Error(
            `defineOnboarding: select field "${field.name}" in step "${step.id}" has no options`,
          )
        claimPath(field.name, step.id)
      }
    } else if (step.type === 'control') {
      if (!step.control)
        throw new Error(
          `defineOnboarding: control name is required (step "${step.id}")`,
        )
      claimPath(step.path ?? step.control, step.id)
    }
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

/**
 * Merge canned section flows into one flow (namespaces preserved). Plain
 * composition — no pack system. Pass `options.schema` to type the merged flow
 * end-to-end (merged flows keep their typing like their parents) and have
 * `completeFlow()` enforce it at the completion gate.
 */
export function mergeOnboardingFlows<
  TValues extends OnboardingValues = OnboardingValues,
>(
  id: string,
  flows: Array<OnboardingFlowDef>,
  options: {
    schema?: StandardSchemaV1<TValues>
  } = {},
): OnboardingFlowDef<TValues> {
  const steps = flows.flatMap((flow) => flow.steps)
  return defineOnboarding<TValues>({
    id,
    schema: options.schema,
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
    } else if (step.type === 'conversation') {
      if (step.collect) {
        for (const key of standardSchemaObjectKeys(step.collect)) {
          paths.add(key)
        }
      }
      // Conversation-embedded controls contribute their value path (F6.6).
      for (const ref of step.controls ?? []) {
        paths.add(
          typeof ref === 'string' ? ref : (ref.path ?? ref.control),
        )
      }
    }
  }
  return paths
}

export function visibleSteps(
  flow: OnboardingFlowDef,
  values: Record<string, unknown>,
  context: Record<string, unknown> = {},
): Array<OnboardingStepDef> {
  return flow.steps.filter((step) =>
    step.when ? step.when({ values, context }) : true,
  )
}
