# `@tanstack/onboarding` (incubating)

Promote-ready mini-monorepo nested inside TanStack CMS while we prove merit.
If this sticks, the intent is to lift this tree into its own TanStack repo with
minimal reshaping.

## Layout

```
onboarding/
  apps/        # standalone dogfood demos (travel with an extract)
  docs/        # design notes + tool authoring guidance
  packages/
    core/      # @tanstack/onboarding-core — headless wizard engine
    ai/        # @tanstack/onboarding-ai — optional LLM tools + prompts
    react/     # @tanstack/onboarding-react — React + TanStack Form adapter
```

## Pillars

- Platform-neutral **headless** core, framework adapters later
- Deep **TanStack Form** integration
- App-defined **custom controls** with explicit LLM **tools**
- Flawless **wizard** flows (account setup and/or product setup)
- Optional conversational LLM (`onboarding-ai`); not required for Form-only flows

## Non-goals (for now)

- Invite create/accept UX
- Voice interaction (text LLM first)
- Publishing outside this workspace until dogfood says keep it

## Workspace

Root `pnpm-workspace.yaml` includes `onboarding/packages/*` and
`onboarding/apps/*`. From the CMS repo root:

```bash
pnpm install
pnpm --filter @tanstack/onboarding-core test:lib
pnpm --filter @tanstack/onboarding-core build
```

## Status

Scaffold / merit spike. APIs are stubs aligned with the living workshop sketch
in the project agent store (`docs/onboarding-workshop.md`). Expect churn.
