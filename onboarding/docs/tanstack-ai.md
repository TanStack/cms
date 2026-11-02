# Live TanStack AI adapter

`@tanstack/onboarding-ai` stays optional. The scripted provider and
`runOnboardingTurn({ provider })` path need no network. When an app has a real
`@tanstack/ai` text adapter, use the live chat path instead.

## Install

```bash
pnpm add @tanstack/ai @tanstack/ai-anthropic # or your provider package
```

`@tanstack/ai` is an **optional peer** of `@tanstack/onboarding-ai`.

## Run a turn

```ts
import { anthropicText } from '@tanstack/ai-anthropic'
import { runOnboardingChat, runOnboardingTurn } from '@tanstack/onboarding-ai'

const adapter = anthropicText('claude-sonnet-4-6')

// Explicit chat helper — TanStack AI owns the tool loop via server tools.
await runOnboardingChat({
  machine,
  adapter,
  userMessage: 'I like basketball',
})

// Or the same via runOnboardingTurn when `adapter` is set and `provider` is not.
await runOnboardingTurn({
  machine,
  adapter,
  userMessage: 'I like basketball',
})
```

## React wizard

```tsx
<OnboardingWizard flow={productSetup} adapter={adapter} />
```

Server tools are bound with `bindOnboardingServerTools(machine)` — each system /
app tool becomes a `toolDefinition(…).server(…)` that writes through the live
machine (`set_field`, `validate`, `advance_step`, …).
