# Namespaces & canned sections

Flows may **merge canned onboarding sections** — plain composition via
`mergeOnboardingFlows`, no pack system. Each step can declare a `namespace`
string id.

```ts
import { mergeOnboardingFlows } from '@tanstack/onboarding-core'

const merged = mergeOnboardingFlows('demo-merged', [accountSetup, productSetup])
await machine.validate() // whole flow
await machine.validate({ namespace: 'account' })
await machine.validate({ namespace: ['account', 'interests'] })
```

`validate` defaults to the **whole flow** and is **async** — it awaits any
async Standard Schemas (e.g. Zod `.refine(async …)`). Use the synchronous
`machine.canAdvance()` fast-path for UI gating; `next()` / `completeFlow()` run
the full async validation and are authoritative.

Namespaces let an LLM or UI check one merged section without failing unrelated
sections still in progress. Pass `options.schema` to `mergeOnboardingFlows` to
keep the merged flow typed end-to-end (and enforced at completion).
