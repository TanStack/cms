# Namespaces & canned sections

Flows may **merge canned onboarding sections** (account pack + interests pack).
Each step can declare a `namespace` string id.

```ts
import { mergeOnboardingFlows } from '@tanstack/onboarding-core'

const merged = mergeOnboardingFlows('demo-merged', [accountSetup, productSetup])
machine.validate() // whole flow
machine.validate({ namespace: 'account' })
machine.validate({ namespace: ['account', 'interests'] })
```

`validate` defaults to the **whole flow**. Namespaces let an LLM or UI check one
section after merging packs without failing unrelated sections still in progress.
