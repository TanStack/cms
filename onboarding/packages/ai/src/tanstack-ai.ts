import type { OnboardingMachine } from '@tanstack/onboarding-core'
import { buildOnboardingSystemPrompt } from './prompt'
import { executeToolCall, resolveAllowedTools } from './tools'
import type { ToolResult } from './tools'
import type { ChatMessage, TurnResult } from './turn'

/** Subset of `@tanstack/ai` used by the live onboarding chat path. */
export type TanStackAiModule = {
  chat: (options: Record<string, unknown>) => Promise<unknown>
  maxIterations: (n: number) => unknown
  toolDefinition: (config: {
    name: string
    description: string
    inputSchema?: unknown
  }) => {
    server: (
      execute: (input: unknown) => Promise<unknown> | unknown,
    ) => { name: string; description: string; execute: typeof execute }
  }
}

function isMissingModule(error: unknown, specifier: string): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code
    if (
      (code === 'ERR_MODULE_NOT_FOUND' ||
        code === 'MODULE_NOT_FOUND' ||
        /Cannot find (module|package)|Failed to resolve|Failed to load/i.test(
          e.message,
        )) &&
      e.message.includes(specifier)
    ) {
      return true
    }
    e = e.cause
  }
  return false
}

/** Load `@tanstack/ai`, or throw a clear install hint. */
export async function loadTanstackAi(): Promise<TanStackAiModule> {
  try {
    return (await import('@tanstack/ai')) as unknown as TanStackAiModule
  } catch (error) {
    if (isMissingModule(error, '@tanstack/ai')) {
      throw new Error(
        'Live onboarding chat needs the optional peer "@tanstack/ai". Install it: pnpm add @tanstack/ai',
      )
    }
    throw error
  }
}

const looseObjectSchema = {
  type: 'object',
  properties: {},
  additionalProperties: true,
} as const

/**
 * Bind allowed onboarding tools as `@tanstack/ai` server tools against a live
 * machine. Tool results are appended to `toolResults` as they run.
 */
export async function bindOnboardingServerTools(
  machine: OnboardingMachine,
  options?: {
    toolAllowlist?: Array<string>
    toolResults?: Array<ToolResult>
    ai?: TanStackAiModule
  },
) {
  const ai = options?.ai ?? (await loadTanstackAi())
  const toolResults = options?.toolResults
  const defs = resolveAllowedTools(options?.toolAllowlist)

  return defs.map((tool) => {
    const inputSchema =
      tool.parameters &&
      typeof tool.parameters === 'object' &&
      '~standard' in tool.parameters
        ? tool.parameters
        : (tool.parameters ?? looseObjectSchema)

    return ai
      .toolDefinition({
        name: tool.name,
        description: tool.description,
        inputSchema: inputSchema as never,
      })
      .server(async (input) => {
        const result = await executeToolCall(machine, {
          name: tool.name,
          arguments: (input ?? {}) as Record<string, unknown>,
        })
        toolResults?.push(result)
        return result
      })
  })
}

/**
 * Run one conversational turn with a live `@tanstack/ai` text adapter.
 * Server tools execute against the machine inside TanStack AI's agent loop —
 * prefer this over `runOnboardingTurn` + a scripted provider when a real model
 * is wired.
 */
export async function runOnboardingChat(options: {
  machine: OnboardingMachine
  /** A `@tanstack/ai` text adapter (e.g. `anthropicText('…')`). */
  adapter: unknown
  userMessage: string
  history?: Array<ChatMessage>
  toolAllowlist?: Array<string>
  maxIterations?: number
  signal?: AbortSignal
  ai?: TanStackAiModule
}): Promise<TurnResult> {
  const ai = options.ai ?? (await loadTanstackAi())
  const toolResults: Array<ToolResult> = []
  const tools = await bindOnboardingServerTools(options.machine, {
    toolAllowlist: options.toolAllowlist,
    toolResults,
    ai,
  })

  const step = options.machine.currentStep
  const system = buildOnboardingSystemPrompt({
    flow: options.machine.flow,
    runtimeContext: JSON.stringify(options.machine.getFlowState(), null, 2),
    stepPrompt:
      step && 'title' in step
        ? `Current step: ${step.id}${step.title ? ` (${step.title})` : ''}`
        : undefined,
  })

  const history = (options.history ?? [])
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

  const messages: Array<ChatMessage> = [
    { role: 'system', content: system },
    ...(options.history ?? []).filter((m) => m.role !== 'system'),
    { role: 'user', content: options.userMessage },
  ]

  const abortController = options.signal ? new AbortController() : undefined
  if (options.signal && abortController) {
    if (options.signal.aborted) abortController.abort(options.signal.reason)
    else {
      options.signal.addEventListener(
        'abort',
        () => abortController.abort(options.signal?.reason),
        { once: true },
      )
    }
  }

  const reply = (await ai.chat({
    adapter: options.adapter as never,
    // Tool generics from dynamic schemas don't line up with chat()'s strict
    // ServerTool union; runtime shape matches cmsTools usage in the CMS.
    tools: tools as never,
    systemPrompts: [system],
    messages: [...history, { role: 'user', content: options.userMessage }],
    stream: false,
    agentLoopStrategy: ai.maxIterations(options.maxIterations ?? 6),
    ...(abortController ? { abortController } : {}),
  })) as string

  messages.push({ role: 'assistant', content: reply })
  return { message: reply, toolResults, messages }
}
