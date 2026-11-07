import type { OnboardingMachine } from '@tanstack/onboarding-core'
import { buildOnboardingSystemPrompt } from './prompt'
import { resolveAllowedTools } from './tools'
import type { ChatMessage } from './turn'

/**
 * The single prompt/history assembly shared by every runner (F8.4). Both
 * `runOnboardingTurn` and any TanStack-AI-backed path build the system prompt
 * and the turn's message list here, so runner choice is transport-only and the
 * two can never drift (two assemblies were "a recipe for synchronization
 * disaster"). The prompt's tool section is built from the *filtered* allowed
 * tools (F8.2), so prompt and offered tools agree.
 */
export function assembleOnboardingSystemPrompt(
  machine: OnboardingMachine,
  toolAllowlist?: Array<string>,
): string {
  const step = machine.currentStep
  return buildOnboardingSystemPrompt({
    flow: machine.flow,
    tools: resolveAllowedTools(machine, toolAllowlist),
    runtimeContext: JSON.stringify(machine.getFlowState(), null, 2),
    stepPrompt:
      step && 'title' in step
        ? `Current step: ${step.id}${step.title ? ` (${step.title})` : ''}`
        : undefined,
  })
}

/**
 * Build the turn's message list: the prior history (system messages dropped)
 * plus the new user message. Tool messages are **kept** — the history is
 * assembled identically for every runner, eliminating the server/client
 * divergence where one path dropped tool messages (F8.4). Transport adapters
 * that need a provider-specific shape convert from this one list.
 */
export function assembleOnboardingMessages(
  history: Array<ChatMessage> | undefined,
  userMessage: string,
): Array<ChatMessage> {
  return [
    ...(history ?? []).filter((m) => m.role !== 'system'),
    { role: 'user', content: userMessage },
  ]
}
