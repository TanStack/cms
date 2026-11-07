# `@tanstack/onboarding` (incubating)

Promote-ready mini-monorepo nested inside TanStack CMS while we prove merit.
If this sticks, lift this tree into its own TanStack repo with minimal reshaping.

## Layout

```
onboarding/
  apps/demo/   # TanStack Start dogfood (account / product / merged / entertainment routes)
  docs/        # tool authoring + namespaces + TanStack AI
  packages/
    core/      # @tanstack/onboarding-core — headless wizard machine
    ai/        # @tanstack/onboarding-ai — optional tools + turn runner
    react/     # @tanstack/react-onboarding — TanStack Form + wizard/chat
```

## Pillars

- Platform-neutral **headless** core + framework adapters
- Deep **TanStack Form** integration
- App-defined **custom controls** with explicit LLM **tools**
- Flawless **wizard** flows (account and/or product setup)
- Optional conversational LLM (`onboarding-ai`)

## API highlights

- **`@tanstack/store` state** — `machine.store` is a `Store<OnboardingMachineState>`;
  `useOnboarding` subscribes via `useStore`, and `machine.state` is the current
  snapshot. No global registries anywhere.
- **Instance-scoped controls & tools** — pass control/tool defs through
  `createOnboardingMachine(flow, { controls, tools })` (a control's `tool` is
  auto-registered) and React control UIs via
  `<OnboardingWizard controls={{ 'sports.teamPicker': TeamPicker }}>` or an
  `<OnboardingProvider>`. See [tool authoring](./docs/tool-authoring.md).
- **TanStack Form is the field engine** — fields render through
  `createFormHook` field components (`TextField`, `SelectField`, …), extended or
  overridden per app with the `fieldComponents` prop; `field.component` names a
  component, `inputType` is the default mapping. Field and step (`schema`)
  validation are Standard Schemas. Within a mounted form step TanStack Form owns
  field state, validation, and error display; the validated values commit to the
  machine on submit (step granularity, not per keystroke).
- **Async validation** — Standard Schemas may return promises.
  `machine.validate()` is async; `canAdvance()` stays a sync fast-path.
- **Typed flows** — give `defineOnboarding` a flow-level
  `schema: StandardSchemaV1` (e.g. a Zod object) and `machine.state.values`,
  `setValue` paths, `onComplete`, and submit handlers are typed by it.
  `mergeOnboardingFlows` takes the same `schema` so merged flows stay typed
  end-to-end. The flow-level schema is also **enforced at completion**:
  `completeFlow()` validates the full values against it as part of the
  completion gate. Per-field, step, control, and conversation `collect` schemas
  validate during the flow — and required-ness lives in those schemas, not a
  `required` flag (required-by-default is repealed; `field.required` is a UI
  hint only).
- **Safe persistence** — `inputType: 'password'` fields (or any field with
  `persist: false`) are stripped from session/local snapshots; chat transcripts
  persist keyed by step id. The same non-persisted set is redacted from
  `getFlowState()`, so secrets never reach the AI `get_flow_state` result.
- **Optional AI** — `@tanstack/onboarding-ai` is an optional peer of the react
  package. Chat UI ships from the `@tanstack/react-onboarding/chat` subpath and
  is injected into the wizard:

  ```tsx
  import { OnboardingChatStep } from '@tanstack/react-onboarding/chat'

  ;<OnboardingWizard
    flow={flow}
    conversation={(step, machine) => (
      <OnboardingChatStep step={step} machine={machine} provider={provider} />
    )}
  />
  ```

  Form-only consumers never install the AI package.

## Quick start

```bash
pnpm install
pnpm --filter @tanstack/onboarding-core --filter @tanstack/onboarding-ai --filter @tanstack/react-onboarding --filter onboarding-demo test:lib
pnpm --filter onboarding-demo dev
```

Demo: http://localhost:5199

## Status

Working merit spike: Form account setup (TanStack Form field components),
control steps, scripted AI product setup, namespaced whole-flow `validate`
(async), session persistence with sensitive-field exclusion, typed flows.
The react adapter is `@tanstack/react-onboarding` (adapter-prefix naming, like
`@tanstack/react-form`). Expect API churn.

Last verified: 2026-11-06 — form-stacking + Tasks 1–3 pass on branch
`onboarding-form-stacking` (parent `main` @ `14ecaed`); green —
`test:lib` 99 passed (core 36, ai 14, react 15, demo 34) and `test:types` clean
across all four packages.
