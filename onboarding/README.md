# `@tanstack/onboarding` (incubating)

Promote-ready mini-monorepo nested inside TanStack CMS while we prove merit.
If this sticks, lift this tree into its own TanStack repo with minimal reshaping.

## Layout

```
onboarding/
  apps/demo/   # TanStack Start dogfood (account / product / merged routes)
  docs/        # tool authoring + namespaces + TanStack AI
  packages/
    core/      # @tanstack/onboarding-core — headless wizard machine
    ai/        # @tanstack/onboarding-ai — optional tools + turn runner
    react/     # @tanstack/onboarding-react — TanStack Form + wizard/chat
```

## Pillars

- Platform-neutral **headless** core + framework adapters
- Deep **TanStack Form** integration
- App-defined **custom controls** with explicit LLM **tools**
- Flawless **wizard** flows (account and/or product setup)
- Optional conversational LLM (`onboarding-ai`)

## Quick start

```bash
pnpm install
pnpm --filter @tanstack/onboarding-core --filter @tanstack/onboarding-ai --filter @tanstack/onboarding-react --filter onboarding-demo test:lib
pnpm --filter onboarding-demo dev
```

Demo: http://localhost:5199

## Status

Working merit spike: Form account setup, control steps, scripted AI product
setup, namespaced whole-flow `validate`, session persistence. Expect API churn.
