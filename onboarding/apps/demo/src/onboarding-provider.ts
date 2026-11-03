import { createRemoteOnboardingProvider } from '@tanstack/onboarding-ai'
import { generateOnboardingTurn } from './onboarding.functions'

/** The wizard's chat provider: every model round runs in a server function. */
export const onboardingProvider = createRemoteOnboardingProvider({
  call: (data, { signal }) => generateOnboardingTurn({ data, signal }),
})
