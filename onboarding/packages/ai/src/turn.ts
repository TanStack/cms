import type { OnboardingMachine } from '@tanstack/onboarding-core'
import {
  assembleOnboardingMessages,
  assembleOnboardingSystemPrompt,
} from './assembly'
import {
  executeToolCall,
  resolveAllowedTools,
  resolveToolApproval,
} from './tools'
import type { ToolApprovalRequest, ToolCall, ToolResult } from './tools'

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** Tool calls requested by an assistant message. */
  toolCalls?: Array<ToolCall>
  /** On `tool` messages: the id of the call this result answers. */
  toolCallId?: string
  name?: string
}

export type OnboardingGenerateInput = {
  /** Onboarding system prompt for this round (base + flow + step + live state). */
  system: string
  /** Conversation so far, without system messages. */
  messages: Array<ChatMessage>
  tools: ReturnType<typeof resolveAllowedTools>
  signal?: AbortSignal
}

export type OnboardingGenerateResult = {
  message: string
  toolCalls?: Array<ToolCall>
}

export type OnboardingAiProvider = {
  /**
   * Produce the next assistant message and optional tool calls. Tool calls
   * run against the local machine; the provider only decides what to call.
   * Use `createRemoteOnboardingProvider` to back this with a server function.
   */
  generate: (
    input: OnboardingGenerateInput,
  ) => Promise<OnboardingGenerateResult>
}

export type TurnResult = {
  message: string
  toolResults: Array<ToolResult>
  /** Conversation after this turn (no system messages). Pass back as `history`. */
  messages: Array<ChatMessage>
}

/**
 * Run one conversational turn against the onboarding machine.
 * Loops tool calls until the provider returns a plain assistant message
 * or `maxToolRounds` is hit.
 *
 * Always provider-driven: in the browser, use
 * `createRemoteOnboardingProvider` so model keys stay server-side. A live
 * model adapter is backed behind that provider via an integration module (the
 * demo's TanStack AI binding is the reference example) — this package never
 * imports an AI SDK.
 */
export async function runOnboardingTurn(options: {
  machine: OnboardingMachine
  provider: OnboardingAiProvider
  history?: Array<ChatMessage>
  userMessage: string
  toolAllowlist?: Array<string>
  maxToolRounds?: number
  signal?: AbortSignal
  /**
   * Approval seam (F8.1): called before a gated tool executes. Return `true` to
   * run it, `false` to deny (a denial becomes a readable tool result, never a
   * throw). Without a handler, a gated tool is denied.
   */
  onApproval?: (req: ToolApprovalRequest) => boolean | Promise<boolean>
  /** Tool names that require approval this turn (system tools included, e.g. `complete_flow`). */
  requireApprovalFor?: Array<string>
}): Promise<TurnResult> {
  if (!options.provider) {
    throw new Error('runOnboardingTurn requires a provider')
  }

  const provider = options.provider
  const tools = resolveAllowedTools(options.machine, options.toolAllowlist)
  const messages: Array<ChatMessage> = assembleOnboardingMessages(
    options.history,
    options.userMessage,
  )

  const toolResults: Array<ToolResult> = []
  const maxRounds = options.maxToolRounds ?? 6

  for (let round = 0; round < maxRounds; round++) {
    const response = await provider.generate({
      system: assembleOnboardingSystemPrompt(
        options.machine,
        options.toolAllowlist,
      ),
      messages,
      tools,
      signal: options.signal,
    })

    if (!response.toolCalls?.length) {
      messages.push({ role: 'assistant', content: response.message })
      return { message: response.message, toolResults, messages }
    }

    const toolCalls = response.toolCalls.map((call, index) => ({
      ...call,
      id: call.id ?? `onboarding_${round}_${index}`,
    }))
    messages.push({
      role: 'assistant',
      content: response.message,
      toolCalls,
    })

    for (const call of toolCalls) {
      // F8.1: pause for approval on gated tools; a denial is a readable result.
      const denied = await resolveToolApproval(options.machine, call, {
        onApproval: options.onApproval,
        requireApprovalFor: options.requireApprovalFor,
      })
      const result = denied ?? (await executeToolCall(options.machine, call))
      toolResults.push(result)
      messages.push({
        role: 'tool',
        name: call.name,
        toolCallId: call.id,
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
