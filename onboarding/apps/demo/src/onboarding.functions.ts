import { createServerFn } from '@tanstack/react-start'
import { parseOnboardingGenerateRequest } from '@tanstack/onboarding-ai'

export type DemoProviderInfo =
  | { kind: 'anthropic' | 'openai'; model: string }
  | { kind: 'scripted' }

export const getDemoProviderInfo = createServerFn({ method: 'GET' }).handler(
  async (): Promise<DemoProviderInfo> => {
    const { demoProviderInfo } = await import('./model.server')
    return demoProviderInfo()
  },
)

/** One model round for the onboarding chat. Keys and adapters stay on the server. */
export const generateOnboardingTurn = createServerFn({ method: 'POST' })
  .validator(parseOnboardingGenerateRequest)
  .handler(async ({ data }) => {
    const { generateDemoTurn } = await import('./model.server')
    return generateDemoTurn(data)
  })
