import { getTool, listTools } from '@tanstack/onboarding-core'
import type {
  OnboardingMachine,
  OnboardingToolDef,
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

export function systemToolCatalog(): Array<OnboardingToolDef> {
  return [
    {
      name: 'get_flow_state',
      description:
        'Return the current step, progress, collected values summary, and what is required next.',
    },
    {
      name: 'set_field',
      description: 'Set a form or control value by field path.',
    },
    {
      name: 'validate',
      description:
        'Validate the whole onboarding flow by default. Pass namespace to limit to canned section id(s).',
    },
    {
      name: 'advance_step',
      description:
        'Advance to the next step only when the current requirements are valid.',
    },
    {
      name: 'go_back',
      description: 'Go back one step in the wizard history.',
    },
    {
      name: 'skip_optional_step',
      description: 'Skip the current step when it is marked optional.',
    },
    {
      name: 'complete_flow',
      description:
        'Complete the flow when all required collections are satisfied.',
    },
  ]
}

export type ToolCall = {
  name: string
  arguments?: Record<string, unknown>
}

export type ToolResult = {
  name: string
  ok: boolean
  result: unknown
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
        machine.setValue(path, args.value)
        return {
          name: call.name,
          ok: true,
          result: { path, value: args.value },
        }
      }
      case 'validate': {
        const namespace = args.namespace as string | Array<string> | undefined
        const result = machine.validate(namespace ? { namespace } : undefined)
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

export async function executeAppTool(
  machine: OnboardingMachine,
  call: ToolCall,
): Promise<ToolResult> {
  const tool = getTool(call.name)
  if (!tool?.execute) {
    return {
      name: call.name,
      ok: false,
      result: { error: `Unknown or non-executable app tool: ${call.name}` },
    }
  }
  try {
    const result = await tool.execute(call.arguments ?? {}, {
      values: machine.values,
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

export function resolveAllowedTools(
  allowlist?: Array<string>,
): Array<OnboardingToolDef> {
  const system = systemToolCatalog()
  const app = listTools()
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
