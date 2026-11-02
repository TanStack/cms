import type { OnboardingMachine } from '@tanstack/onboarding-core'
import { buildOnboardingSystemPrompt } from './prompt'
import { executeToolCall, resolveAllowedTools } from './tools'
import type { ToolCall, ToolResult } from './tools'

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  toolCallId?: string
  name?: string
}

export type OnboardingAiProvider = {
  /**
   * Produce the next assistant message and optional tool calls.
   * Apps plug TanStack AI / OpenAI / etc. here.
   */
  generate: (input: {
    messages: Array<ChatMessage>
    tools: ReturnType<typeof resolveAllowedTools>
    signal?: AbortSignal
  }) => Promise<{
    message: string
    toolCalls?: Array<ToolCall>
  }>
}

export type TurnResult = {
  message: string
  toolResults: Array<ToolResult>
  messages: Array<ChatMessage>
}

/**
 * Run one conversational turn against the onboarding machine.
 * Loops tool calls until the provider returns a plain assistant message
 * or `maxToolRounds` is hit.
 */
export async function runOnboardingTurn(options: {
  machine: OnboardingMachine
  provider?: OnboardingAiProvider
  /**
   * Live `@tanstack/ai` text adapter. When set (and `provider` is omitted),
   * delegates to `runOnboardingChat` so TanStack AI owns the tool loop.
   */
  adapter?: unknown
  history?: Array<ChatMessage>
  userMessage: string
  toolAllowlist?: Array<string>
  maxToolRounds?: number
  signal?: AbortSignal
}): Promise<TurnResult> {
  if (!options.provider) {
    if (!options.adapter) {
      throw new Error(
        'runOnboardingTurn requires either a provider or a TanStack AI adapter',
      )
    }
    const { runOnboardingChat } = await import('./tanstack-ai')
    return runOnboardingChat({
      machine: options.machine,
      adapter: options.adapter,
      history: options.history,
      userMessage: options.userMessage,
      toolAllowlist: options.toolAllowlist,
      maxIterations: options.maxToolRounds,
      signal: options.signal,
    })
  }

  const provider = options.provider
  const tools = resolveAllowedTools(options.toolAllowlist)
  const step = options.machine.currentStep
  const system = buildOnboardingSystemPrompt({
    flow: options.machine.flow,
    runtimeContext: JSON.stringify(options.machine.getFlowState(), null, 2),
    stepPrompt:
      step && 'title' in step
        ? `Current step: ${step.id}${step.title ? ` (${step.title})` : ''}`
        : undefined,
  })

  const messages: Array<ChatMessage> = [
    { role: 'system', content: system },
    ...(options.history ?? []).filter((m) => m.role !== 'system'),
    { role: 'user', content: options.userMessage },
  ]

  const toolResults: Array<ToolResult> = []
  const maxRounds = options.maxToolRounds ?? 6

  for (let round = 0; round < maxRounds; round++) {
    const response = await provider.generate({
      messages,
      tools,
      signal: options.signal,
    })

    if (!response.toolCalls?.length) {
      messages.push({ role: 'assistant', content: response.message })
      return { message: response.message, toolResults, messages }
    }

    messages.push({
      role: 'assistant',
      content: response.message || '(tool call)',
    })

    for (const call of response.toolCalls) {
      const result = await executeToolCall(options.machine, call)
      toolResults.push(result)
      messages.push({
        role: 'tool',
        name: call.name,
        content: JSON.stringify(result),
      })
    }
  }

  const fallback =
    'I hit the tool-call limit for this turn. Please try again or use the form controls.'
  messages.push({ role: 'assistant', content: fallback })
  return { message: fallback, toolResults, messages }
}

/**
 * Deterministic scripted provider for demos / tests — no network.
 * Understands simple "my interests are X, Y" and "set name to X" patterns,
 * and drives system tools accordingly.
 */
export function createScriptedOnboardingProvider(
  script: Array<{
    match: RegExp
    reply: string
    toolCalls?: Array<ToolCall>
  }>,
): OnboardingAiProvider {
  return {
    async generate({ messages }) {
      const last = messages[messages.length - 1]
      const lastUser = [...messages].reverse().find((m) => m.role === 'user')
      const text = lastUser?.content ?? ''
      for (const entry of script) {
        if (!entry.match.test(text)) continue
        // After tools have run, return the reply only — avoid tool-call loops.
        if (last?.role === 'tool') {
          return { message: entry.reply }
        }
        return {
          message: entry.reply,
          toolCalls: entry.toolCalls,
        }
      }
      return {
        message:
          "Tell me what you'd like to set — for example interests or a display name — and I'll update your onboarding.",
      }
    },
  }
}
