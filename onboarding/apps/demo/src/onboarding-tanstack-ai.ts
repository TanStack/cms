import type { OnboardingMachine } from '@tanstack/onboarding-core'
import {
  assembleOnboardingMessages,
  assembleOnboardingSystemPrompt,
  executeToolCall,
  parseOnboardingGenerateResponse,
  resolveAllowedTools,
  resolveToolApproval,
} from '@tanstack/onboarding-ai'
import type {
  ChatMessage,
  OnboardingGenerateHandler,
  OnboardingGenerateRequest,
  OnboardingGenerateResponse,
  ToolApprovalRequest,
  ToolCall,
  ToolResult,
  TurnResult,
} from '@tanstack/onboarding-ai'

/**
 * TanStack AI binding for onboarding, kept as a **reference example** in the
 * demo rather than baked into `@tanstack/onboarding-ai` (F9.3 / brief §5.5).
 * The ai package is provider-neutral and compiles without `@tanstack/ai`; this
 * module is the one place that depends on it. Any AI handler can back a
 * provider the same way.
 */

/** Subset of `@tanstack/ai` used by the live onboarding chat path. */
export type TanStackAiModule = {
  /** `Promise<{ text, chunks }>` with `stream: false`, an async iterable of chunks with `stream: true`. */
  chat: (options: Record<string, unknown>) => unknown
  maxIterations: (n: number) => unknown
  toolDefinition: (config: {
    name: string
    description: string
    inputSchema?: unknown
  }) => {
    server: (execute: (input: unknown) => Promise<unknown> | unknown) => {
      name: string
      description: string
      execute: typeof execute
    }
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
    /** Approval seam (F8.1) — honored by this runner too, via `resolveToolApproval`. */
    onApproval?: (req: ToolApprovalRequest) => boolean | Promise<boolean>
    requireApprovalFor?: Array<string>
  },
) {
  const ai = options?.ai ?? (await loadTanstackAi())
  const toolResults = options?.toolResults
  const defs = resolveAllowedTools(machine, options?.toolAllowlist)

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
        const call: ToolCall = {
          name: tool.name,
          arguments: (input ?? {}) as Record<string, unknown>,
        }
        // Same approval seam as runOnboardingTurn — denial is a readable result.
        const denied = await resolveToolApproval(machine, call, {
          onApproval: options?.onApproval,
          requireApprovalFor: options?.requireApprovalFor,
        })
        const result = denied ?? (await executeToolCall(machine, call))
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

  // F8.4: one shared assembly — same system prompt and message list the
  // provider-driven runner uses. Tool messages are kept (toModelMessages maps
  // them); no server/client history divergence.
  const system = assembleOnboardingSystemPrompt(
    options.machine,
    options.toolAllowlist,
  )
  const messages: Array<ChatMessage> = assembleOnboardingMessages(
    options.history,
    options.userMessage,
  )

  const abortController = linkAbortController(options.signal)

  const { text: reply } = (await ai.chat({
    adapter: options.adapter as never,
    // Tool generics from dynamic schemas don't line up with chat()'s strict
    // ServerTool union; runtime shape matches cmsTools usage in the CMS.
    tools: tools as never,
    systemPrompts: [system],
    messages: toModelMessages(messages),
    stream: false,
    agentLoopStrategy: ai.maxIterations(options.maxIterations ?? 6),
    ...(abortController ? { abortController } : {}),
  })) as { text: string }

  messages.push({ role: 'assistant', content: reply })
  return { message: reply, toolResults, messages }
}

function linkAbortController(
  signal: AbortSignal | undefined,
): AbortController | undefined {
  if (!signal) return undefined
  const controller = new AbortController()
  if (signal.aborted) controller.abort(signal.reason)
  else {
    signal.addEventListener('abort', () => controller.abort(signal.reason), {
      once: true,
    })
  }
  return controller
}

type ModelMessage = {
  role: 'user' | 'assistant' | 'tool'
  content: string | null
  toolCalls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  toolCallId?: string
}

/** Onboarding chat messages → `@tanstack/ai` ModelMessages. */
function toModelMessages(messages: Array<ChatMessage>): Array<ModelMessage> {
  const answered = new Set(
    messages.flatMap((m) =>
      m.role === 'tool' && m.toolCallId ? [m.toolCallId] : [],
    ),
  )
  return messages.flatMap((m): Array<ModelMessage> => {
    if (m.role === 'user') return [{ role: 'user', content: m.content }]
    if (m.role === 'assistant') {
      // A call without a result would leave the provider with a dangling tool_use.
      const toolCalls = (m.toolCalls ?? [])
        .filter((call) => call.id && answered.has(call.id))
        .map((call) => ({
          id: call.id!,
          type: 'function' as const,
          function: {
            name: call.name,
            arguments: JSON.stringify(call.arguments ?? {}),
          },
        }))
      if (!m.content && !toolCalls.length) return []
      return [
        {
          role: 'assistant' as const,
          content: m.content || null,
          ...(toolCalls.length ? { toolCalls } : {}),
        },
      ]
    }
    if (m.role === 'tool' && m.toolCallId) {
      return [
        {
          role: 'tool' as const,
          content: m.content,
          toolCallId: m.toolCallId,
        },
      ]
    }
    return []
  })
}

type StreamChunk = {
  type: string
  delta?: string
  toolCallId?: string
  toolCallName?: string
  toolName?: string
  input?: unknown
  message?: string
  error?: { message?: string }
}

function parseArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export type TanstackAiOnboardingOptions = {
  /** Any `@tanstack/ai` text adapter, e.g. `anthropicText('claude-sonnet-4-6')`. */
  adapter: unknown
  /** Provider-specific options forwarded to `chat({ modelOptions })`. */
  modelOptions?: Record<string, unknown>
  /** Inject `@tanstack/ai` (tests). Defaults to a dynamic import of the peer. */
  ai?: TanStackAiModule
}

/**
 * Answer one onboarding model round with a `@tanstack/ai` text adapter.
 * Server-side only: tools are advertised to the model but not executed here —
 * their calls are returned so the browser runs them against the wizard.
 */
export async function generateWithTanstackAi(
  request: OnboardingGenerateRequest,
  options: TanstackAiOnboardingOptions & { signal?: AbortSignal },
): Promise<OnboardingGenerateResponse> {
  const ai = options.ai ?? (await loadTanstackAi())
  // Definition-only tools are client tools: chat() stops and reports the calls.
  const tools = request.tools.map((tool) =>
    ai.toolDefinition({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }),
  )
  const abortController = linkAbortController(options.signal)

  const stream = ai.chat({
    adapter: options.adapter as never,
    tools: tools as never,
    systemPrompts: [request.system],
    messages: toModelMessages(request.messages),
    stream: true,
    agentLoopStrategy: ai.maxIterations(1),
    ...(options.modelOptions ? { modelOptions: options.modelOptions } : {}),
    ...(abortController ? { abortController } : {}),
  }) as AsyncIterable<StreamChunk>

  let message = ''
  const calls = new Map<
    string,
    { name: string; args: string; input?: unknown }
  >()
  for await (const chunk of stream) {
    switch (chunk.type) {
      case 'TEXT_MESSAGE_CONTENT':
        message += chunk.delta ?? ''
        break
      case 'TOOL_CALL_START':
        if (chunk.toolCallId) {
          calls.set(chunk.toolCallId, {
            name: chunk.toolCallName ?? chunk.toolName ?? '',
            args: '',
          })
        }
        break
      case 'TOOL_CALL_ARGS': {
        const call = chunk.toolCallId ? calls.get(chunk.toolCallId) : undefined
        if (call) call.args += chunk.delta ?? ''
        break
      }
      case 'TOOL_CALL_END': {
        const call = chunk.toolCallId ? calls.get(chunk.toolCallId) : undefined
        if (call && chunk.input !== undefined) call.input = chunk.input
        break
      }
      case 'RUN_ERROR':
        throw new Error(
          chunk.error?.message ?? chunk.message ?? 'Model call failed',
        )
    }
  }

  const toolCalls: Array<ToolCall> = [...calls]
    .filter(([, call]) => call.name)
    .map(([id, call]) => ({
      id,
      name: call.name,
      arguments:
        call.input &&
        typeof call.input === 'object' &&
        !Array.isArray(call.input)
          ? (call.input as Record<string, unknown>)
          : parseArguments(call.args),
    }))

  return parseOnboardingGenerateResponse({ message, toolCalls })
}

/**
 * Turn a `@tanstack/ai` text adapter into an `OnboardingGenerateHandler` —
 * mount it behind any HTTP route, or pass it straight to
 * `createRemoteOnboardingProvider({ call })` when already on the server.
 */
export function createTanstackAiOnboardingHandler(
  options: TanstackAiOnboardingOptions,
): OnboardingGenerateHandler {
  return (request, context) =>
    generateWithTanstackAi(request, { ...options, signal: context?.signal })
}
