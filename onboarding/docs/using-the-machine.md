# Using the machine

`createOnboardingMachine(flow, options)` returns a headless, framework-neutral
machine backed by a `@tanstack/store` Store. The react adapter wraps it with
`useOnboarding`; everything here is available headless.

```ts
import { createOnboardingMachine } from '@tanstack/onboarding-core'

const machine = createOnboardingMachine(flow, {
  context: { auth },
  initialValues: { email: auth.email },
  onComplete: async (values) => save(values),
})
```

## Options

| Option | What it does |
| --- | --- |
| `context` | Read-only app context handed to each step's `when` predicate (signed-in user, flags). Does **not** seed values. |
| `initialValues` | Partial starting values, merged over the per-field defaults. |
| `initialSnapshot` | A previously saved `PersistSnapshot` to resume from (see below). |
| `onSave(snapshot)` | Fired (coalesced) whenever the persistable snapshot changes. |
| `onCancel(snapshot)` | Fired once by `cancel()`. |
| `onComplete(values)` | Fired once the completion gate passes. |
| `controls` | Instance-scoped control defs (a control's `tool` is auto-registered). |
| `tools` | Instance-scoped app tools. |
| `submits` | Form-step submit handlers, keyed by the step's `submit` id. |

Control / tool / submit references in the flow are cross-checked at
construction: an unregistered reference throws, naming the step. See
[Persistence & resume](./persistence-and-resume.md) for the hook options.

### One precedence rule

A supplied `initialSnapshot` **supersedes `initialValues`** — if you resume from
a snapshot, its values win. Nothing else layers; there is one source of initial
state per construction.

## Verbs

- `next({ skipStepValidation? })` — validate the current step, run its submit
  handler, advance; on the last step runs the completion gate. Returns a
  `ValidationResult`. `skipStepValidation` is an adapter escape hatch (the Form
  adapter already validated) — headless callers never pass it.
- `back()` → `{ moved, stepId }` — step back over the history stack, skipping
  steps hidden by later answers. Clears `complete` (so Back works from the
  completion screen).
- `goTo(stepId)` — jump to a visible step, pushing the current step onto history.
- `skip()` — skip the current step when it is `optional`.
- `completeFlow()` — run the completion gate directly.
- `cancel()` — mark the flow `cancelled`, fire `onCancel` once, stop saves.
  Idempotent. Distinct from `reset()`.
- `reset()` — start over from initial state (fires a fresh `onSave`).
- `validate(options?)` — async; validates the whole flow, a namespace, or the
  current step. See [Validation](./validation.md).
- `canAdvance()` — sync fast-path for UI gating.
- `setValue(path, value)` / `setValues(patch)` — write values (typed by the
  flow schema).
- `getChatHistory(stepId)` / `setChatHistory(stepId, messages)` — conversation
  transcript, kept on the machine.
- `getFlowState()` — on-demand snapshot for the AI surface (step, progress,
  redacted values, `requiredNext`). Not for per-render reads — use `state`.

## `state` vs `store.state`

`machine.store` is the `Store<OnboardingMachineState>` — subscribe to it
directly or via `useStore(machine.store)`. `machine.state` is a shortcut for
`store.state` **typed by the flow schema** (`state.values` is `TValues`); it is
the current snapshot, not reactive on its own. Read `machine.state` for a typed
one-off; subscribe to `machine.store` to re-render on change. `state.stepIndex`
and `state.totalSteps` are cheap derived fields — use them for progress UI
instead of calling `getFlowState()` each render.
