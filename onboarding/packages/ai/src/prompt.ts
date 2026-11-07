import type {
  OnboardingFlowDef,
  OnboardingToolDef,
  SystemPromptExtension,
} from '@tanstack/onboarding-core'
import { systemToolCatalog } from './tools'

export const BASE_ONBOARDING_SYSTEM_PROMPT = `You help a user complete an onboarding wizard.
Use tools to read state, set fields, validate, and advance.
Prefer validate before advance_step.
Do not invent required field values the user has not provided.
Honor optional steps — offer skip_optional_step when appropriate.
When the user provides information, call set_field (or the matching app tool) then validate.`

/**
 * F1.6: `field.description` is LLM-facing. The single place it reaches the
 * model is here — a "Fields" guide in the system prompt — so models can use
 * each field's intent when deciding what to fill via `set_field`. (Documented
 * in docs/tanstack-ai.md.)
 */
function fieldGuide(flow: OnboardingFlowDef): string {
  const lines: Array<string> = []
  for (const step of flow.steps) {
    if (step.type !== 'form') continue
    for (const field of step.fields) {
      if (field.readOnly || !field.description) continue
      const label = field.label ? ` (${field.label})` : ''
      lines.push(`- ${field.name}${label}: ${field.description}`)
    }
  }
  return lines.length ? `Fields:\n${lines.join('\n')}` : ''
}

export function buildOnboardingSystemPrompt(options: {
  flow: OnboardingFlowDef
  /**
   * F8.2: the tools actually offered to the model this round — the same
   * `resolveAllowedTools` output the provider receives. The prompt's tool
   * section is built from exactly this set, so prompt and offered tools can
   * never disagree. Omitted → falls back to the full system-tool catalog.
   */
  tools?: Array<OnboardingToolDef>
  stepPrompt?: SystemPromptExtension | string
  runtimeContext?: string
}): string {
  const parts: Array<string> = [BASE_ONBOARDING_SYSTEM_PROMPT]

  const toolSet = options.tools ?? systemToolCatalog()
  const toolLines = toolSet
    .map((tool) => `- ${tool.name}: ${tool.description}`)
    .join('\n')
  if (toolLines) parts.push(`Tools:\n${toolLines}`)

  const fields = fieldGuide(options.flow)
  if (fields) parts.push(fields)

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
