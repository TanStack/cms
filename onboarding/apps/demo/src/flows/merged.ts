import { mergeOnboardingFlows } from '@tanstack/onboarding-core'
import { accountSetup } from './account'
import { productSetup } from './product'

/** Example of merging canned sections into one flow. */
export const mergedDemo = mergeOnboardingFlows(
  'demo-merged',
  [accountSetup, productSetup],
  { persistence: 'none' },
)
