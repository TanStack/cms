import { parseOnboardingGenerateResponse } from '@tanstack/onboarding-ai'
import type {
  OnboardingGenerateRequest,
  OnboardingGenerateResponse,
} from '@tanstack/onboarding-ai'
import { generateWithTanstackAi } from './onboarding-tanstack-ai'
import { createDemoProvider } from './provider'
import type { DemoProviderInfo } from './onboarding.functions'

const ANTHROPIC_MODEL = 'claude-sonnet-4-6'
const OPENAI_MODEL = 'gpt-5-mini'

export function demoProviderInfo(): DemoProviderInfo {
  if (process.env.ANTHROPIC_API_KEY) {
    return { kind: 'anthropic', model: ANTHROPIC_MODEL }
  }
  if (process.env.OPENAI_API_KEY) {
    return { kind: 'openai', model: OPENAI_MODEL }
  }
  return { kind: 'scripted' }
}

export async function generateDemoTurn(
  request: OnboardingGenerateRequest,
): Promise<OnboardingGenerateResponse> {
  const info = demoProviderInfo()
  if (info.kind === 'anthropic') {
    const { anthropicText } = await import('@tanstack/ai-anthropic')
    return generateWithTanstackAi(request, {
      adapter: anthropicText(ANTHROPIC_MODEL),
    })
  }
  if (info.kind === 'openai') {
    const { openaiText } = await import('@tanstack/ai-openai')
    return generateWithTanstackAi(request, {
      adapter: openaiText(OPENAI_MODEL),
    })
  }
  return parseOnboardingGenerateResponse(
    await createDemoProvider().generate({ ...request, tools: [] }),
  )
}
