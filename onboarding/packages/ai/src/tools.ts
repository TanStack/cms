import {
  fieldValidationSchema,
  isStandardSchema,
  validateStandardSchema,
  writableFieldPaths,
} from '@tanstack/onboarding-core/internal'
import type {
  OnboardingMachine,
  OnboardingToolDef,
  StandardSchemaV1,
} from '@tanstack/onboarding-core'

/**
 * Built-in system tools for conversational onboarding.
 * App tools must follow the same authoring shape — see onboarding/docs.
 */
export const ONBOARDING_SYSTEM_TOOLS = [
  'get_flow_state',
  'set_field',
  'validate',
  'advance_step',
  'go_back',
  'skip_optional_step',
  'complete_flow',
] as const

export type OnboardingSystemToolName = (typeof ONBOARDING_SYSTEM_TOOLS)[number]

const NO_ARGS = { type: 'object', properties: {} } as const

export function systemToolCatalog(): Array<OnboardingToolDef> {
  return [
    {
      name: 'get_flow_state',
      description:
        'Return the current step, progress, collected values summary, and what is required next.',
      parameters: NO_ARGS,
    },
    {
      name: 'set_field',
      description: 'Set a form or control value by field path.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Field path, e.g. "interests" or "email".',
          },
          value: {
            description:
              'Value to store. Use the type the field expects (string, array of strings, …).',
          },
        },
        required: ['path', 'value'],
      },
    },
    {
      name: 'validate',
      description:
        'Validate the whole onboarding flow by default. Pass namespace to limit to canned section id(s).',
      parameters: {
        type: 'object',
        properties: {
          namespace: {
            anyOf: [
              { type: 'string' },
              { type: 'array', items: { type: 'string' } },
            ],
            description: 'Optional canned section id(s) to validate.',
          },
        },
      },
    },
    {
      name: 'advance_step',
      description:
        'Advance to the next step only when the current requirements are valid.',
      parameters: NO_ARGS,
    },
    {
      name: 'go_back',
      description: 'Go back one step in the wizard history.',
      parameters: NO_ARGS,
    },
    {
      name: 'skip_optional_step',
      description: 'Skip the current step when it is marked optional.',
      parameters: NO_ARGS,
    },
    {
      name: 'complete_flow',
      description:
        'Complete the flow when all required collections are satisfied.',
      parameters: NO_ARGS,
    },
  ]
}

export type ToolCall = {
  /** Provider tool-call id. Required to pair results on multi-round turns with live models. */
  id?: string
  name: string
  arguments?: Record<string, unknown>
}

/** JSON-serializable tool description sent to a remote model. */
export type OnboardingToolSpec = {
  name: string
  description: string
  /** JSON Schema for the tool arguments. */
  inputSchema: Record<string, unknown>
}

type StandardJsonSchemaCarrier = {
  '~standard': {
    jsonSchema?: {
      input: (options: { target: string }) => Record<string, unknown>
    }
  }
}

/**
 * JSON Schema for a tool's `parameters`. Standard Schemas that also implement
 * Standard JSON Schema (Zod 4, Valibot, ArkType) are converted; plain objects
 * are treated as JSON Schema already.
 */
export function toolParametersToJsonSchema(
  parameters: OnboardingToolDef['parameters'],
): Record<string, unknown> {
  if (!parameters) return { ...NO_ARGS }
  if ('~standard' in parameters) {
    const jsonSchema = (parameters as StandardJsonSchemaCarrier)['~standard']
      .jsonSchema
    if (!jsonSchema) {
      return { type: 'object', additionalProperties: true }
    }
    const { $schema: _ignored, ...schema } = jsonSchema.input({
      target: 'draft-07',
    })
    return schema
  }
  return parameters
}

export function toOnboardingToolSpecs(
  tools: Array<OnboardingToolDef>,
): Array<OnboardingToolSpec> {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: toolParametersToJsonSchema(tool.parameters),
  }))
}

export type ToolResult = {
  name: string
  ok: boolean
  result: unknown
}

/**
 * The declared schema that `set_field` validates a value against for `path`
 * (F8.3): a form field's declared schema, or a control step's `schema`
 * (falling back to its control def's). Conversation `collect` keys have no
 * isolated per-key schema, so they validate on the step, not here.
 */
function fieldSchemaForPath(
  machine: OnboardingMachine,
  path: string,
): StandardSchemaV1 | undefined {
  for (const step of machine.flow.steps) {
    if (step.type === 'form') {
      const field = step.fields.find((f) => f.name === path)
      if (field) return fieldValidationSchema(field)
    } else if (step.type === 'control') {
      if ((step.path ?? step.control) === path) {
        return step.schema ?? machine.getControl(step.control)?.schema
      }
    }
  }
  return undefined
}

/** A pending tool call awaiting approval (F8.1). */
export type ToolApprovalRequest = {
  call: ToolCall
  tool: OnboardingToolDef | undefined
}

/**
 * Decide whether a tool call requires approval before executing (F8.1). A tool
 * is gated when it appears in `requireApprovalFor` (works for system tools too —
 * this is how `complete_flow` is made markable) or its def sets
 * `requiresApproval: true`.
 */
export function toolRequiresApproval(
  machine: OnboardingMachine,
  call: ToolCall,
  requireApprovalFor?: Array<string>,
): boolean {
  if (requireApprovalFor?.includes(call.name)) return true
  return machine.getTool(call.name)?.requiresApproval === true
}

/** The readable tool result for a denied approval — a result, never a throw (F8.1). */
export function approvalDeniedResult(call: ToolCall): ToolResult {
  return {
    name: call.name,
    ok: false,
    result: {
      error: `Tool "${call.name}" requires approval and was not approved. Explain to the user why it is needed, or choose a different action.`,
      approvalDenied: true,
    },
  }
}

/**
 * Resolve approval for a pending call: returns the denial result to surface to
 * the model, or `null` when the call is approved (or needs no approval). When a
 * tool is gated but no `onApproval` handler is supplied, approval defaults to
 * denied so a gated tool can never execute unprompted.
 */
export async function resolveToolApproval(
  machine: OnboardingMachine,
  call: ToolCall,
  options: {
    onApproval?: (req: ToolApprovalRequest) => boolean | Promise<boolean>
    requireApprovalFor?: Array<string>
  },
): Promise<ToolResult | null> {
  if (!toolRequiresApproval(machine, call, options.requireApprovalFor)) {
    return null
  }
  const tool = machine.getTool(call.name)
  const approved = options.onApproval
    ? await options.onApproval({ call, tool })
    : false
  return approved ? null : approvalDeniedResult(call)
}

export async function executeSystemTool(
  machine: OnboardingMachine,
  call: ToolCall,
): Promise<ToolResult> {
  const args = call.arguments ?? {}
  try {
    switch (call.name) {
      case 'get_flow_state':
        return { name: call.name, ok: true, result: machine.getFlowState() }
      case 'set_field': {
        const path = String(args.path ?? '')
        if (!path) throw new Error('set_field requires path')
        // Only paths the flow definition declares are writable: non-readOnly
        // form fields, control paths, and conversation `collect` keys.
        const writable = writableFieldPaths(machine.flow)
        if (!writable.has(path)) {
          throw new Error(
            `set_field: "${path}" is not a writable field in this flow (unknown path or read-only field)`,
          )
        }
        // F8.3: validate the value against the field's declared schema when one
        // exists. On failure the write does not land; the issues come back as
        // readable text so the model can self-correct (not a throw, not a hard
        // block on the conversation).
        const schema = fieldSchemaForPath(machine, path)
        if (schema) {
          const validated = validateStandardSchema(schema, args.value, path)
          const issues =
            validated instanceof Promise ? await validated : validated
          if (issues.length) {
            return {
              name: call.name,
              ok: false,
              result: {
                error: `set_field: value for "${path}" is invalid — not written.`,
                issues: issues.map((i) => ({
                  path: i.path,
                  message: i.message,
                })),
              },
            }
          }
        }
        machine.setValue(path, args.value)
        return {
          name: call.name,
          ok: true,
          result: { path, value: args.value },
        }
      }
      case 'validate': {
        const namespace = args.namespace as string | Array<string> | undefined
        const result = await machine.validate(
          namespace ? { namespace } : undefined,
        )
        return { name: call.name, ok: result.ok, result }
      }
      case 'advance_step': {
        const result = await machine.next()
        return { name: call.name, ok: result.ok, result }
      }
      case 'go_back':
        machine.back()
        return {
          name: call.name,
          ok: true,
          result: machine.getFlowState(),
        }
      case 'skip_optional_step': {
        const result = await machine.skip()
        return { name: call.name, ok: result.ok, result }
      }
      case 'complete_flow': {
        const result = await machine.completeFlow()
        return { name: call.name, ok: result.ok, result }
      }
      default:
        return {
          name: call.name,
          ok: false,
          result: { error: `Unknown system tool: ${call.name}` },
        }
    }
  } catch (error) {
    return {
      name: call.name,
      ok: false,
      result: {
        error: error instanceof Error ? error.message : 'Tool failed',
      },
    }
  }
}

type StandardPathSegment = unknown

function standardIssuePath(path: ReadonlyArray<StandardPathSegment>): string {
  return path
    .map((segment) =>
      segment !== null && typeof segment === 'object' && 'key' in segment
        ? String((segment as { key: unknown }).key)
        : String(segment),
    )
    .join('.')
}

export async function executeAppTool(
  machine: OnboardingMachine,
  call: ToolCall,
): Promise<ToolResult> {
  const tool = machine.getTool(call.name)
  if (!tool?.execute) {
    return {
      name: call.name,
      ok: false,
      result: { error: `Unknown or non-executable app tool: ${call.name}` },
    }
  }
  let args = call.arguments ?? {}
  // Model-supplied arguments are untrusted — validate them against the tool's
  // Standard Schema before execution so the model can self-correct (C4).
  if (isStandardSchema(tool.parameters)) {
    const validated = await tool.parameters['~standard'].validate(args)
    if (validated.issues) {
      return {
        name: call.name,
        ok: false,
        result: {
          error: `Invalid arguments for tool "${call.name}"`,
          issues: validated.issues.map((issue) => ({
            path: issue.path ? standardIssuePath(issue.path) : '',
            message: issue.message,
          })),
        },
      }
    }
    args = validated.value as Record<string, unknown>
  }
  try {
    const result = await tool.execute(args, {
      values: machine.state.values,
      setValue: (path, value) => machine.setValue(path, value),
      setValues: (patch) => machine.setValues(patch),
    })
    return { name: call.name, ok: true, result }
  } catch (error) {
    return {
      name: call.name,
      ok: false,
      result: {
        error: error instanceof Error ? error.message : 'App tool failed',
      },
    }
  }
}

/**
 * System tools + the machine's instance-scoped app tools, optionally filtered
 * by an allowlist of tool names.
 */
export function resolveAllowedTools(
  machine: OnboardingMachine,
  allowlist?: Array<string>,
): Array<OnboardingToolDef> {
  const system = systemToolCatalog()
  const app = machine.listTools()
  if (!allowlist) return [...system, ...app]
  const wanted = new Set(allowlist)
  return [...system, ...app].filter((tool) => wanted.has(tool.name))
}

export async function executeToolCall(
  machine: OnboardingMachine,
  call: ToolCall,
): Promise<ToolResult> {
  if ((ONBOARDING_SYSTEM_TOOLS as ReadonlyArray<string>).includes(call.name)) {
    return executeSystemTool(machine, call)
  }
  return executeAppTool(machine, call)
}
