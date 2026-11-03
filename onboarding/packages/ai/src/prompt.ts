import type {
  OnboardingFlowDef,
  SystemPromptExtension,
} from '@tanstack/onboarding-core'
import { systemToolCatalog } from './tools'

export const BASE_ONBOARDING_SYSTEM_PROMPT = `You help a user complete an onboarding wizard.
Use tools to read state, set fields, validate, and advance.
Prefer validate before advance_step.
Do not invent required field values the user has not provided.
Honor optional steps — offer skip_optional_step when appropriate.
When the user provides information, call set_field (or the matching app tool) then validate.`

export function buildOnboardingSystemPrompt(options: {
  flow: OnboardingFlowDef
  stepPrompt?: SystemPromptExtension | string
  runtimeContext?: string
}): string {
  const parts: Array<string> = [BASE_ONBOARDING_SYSTEM_PROMPT]

  const toolLines = systemToolCatalog()
    .map((tool) => `- ${tool.name}: ${tool.description}`)
    .join('\n')
  parts.push(`System tools:\n${toolLines}`)

  if (options.flow.systemPrompt?.prepend) {
    parts.push(options.flow.systemPrompt.prepend)
  }
  if (options.flow.systemPrompt?.append) {
    parts.push(options.flow.systemPrompt.append)
  }

  if (typeof options.stepPrompt === 'string') {
    parts.push(options.stepPrompt)
  } else if (options.stepPrompt) {
    if (options.stepPrompt.prepend) parts.push(options.stepPrompt.prepend)
    if (options.stepPrompt.append) parts.push(options.stepPrompt.append)
  }

  if (options.runtimeContext) parts.push(options.runtimeContext)

  return parts.filter(Boolean).join('\n\n')
}
