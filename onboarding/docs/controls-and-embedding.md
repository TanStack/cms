# Controls & embedding

A **control** is app-owned UI for a value the built-in field components don't
cover (a team picker, a TMDB search, …). It is split in two: a framework-neutral
def (`OnboardingControlDef`, with an optional `schema` and `tool`) registered on
the machine, and a React component registered on the wizard / provider. Both are
keyed by the control `id`.

## Typed controls

`OnboardingControlDef<TValue>` and `ControlRenderProps<TValue>` are generic over
the control's value. The pairing helper ties them at the definition site:

```tsx
import { onboardingControl } from '@tanstack/react-onboarding'
import type { ControlRenderProps } from '@tanstack/react-onboarding'

const teamsDef = { id: 'sports.teamPicker', schema: z.array(z.string()) }

function TeamPicker({ value, onChange }: ControlRenderProps<Array<string>>) {
  // value is string[] — no cast
}

const teamPicker = onboardingControl(teamsDef, TeamPicker)
// teamPicker.def → machine controls, teamPicker.component → wizard controls map
```

`onboardingControl(def, component)` fails to compile if the component's `TValue`
disagrees with the def's schema. Registries stay heterogeneous (erased to
`unknown`) — **infer at definition, erase at registry**. Where the typed-flow
machinery doesn't reach a control's value type, this per-site pairing is the
floor.

## Mount-time check

The React counterpart of core's construction check: at wizard/provider mount,
every control id the flow references is compared against the provided
components. A missing component **throws in development** (naming the control id
and the step) instead of rendering a mid-flow fallback. Production keeps the
in-flow fallback text. Headless consumers can call `useControlComponentCheck(flow)`
inside their provider.

## Schema precedence

When both are present, a **control step's `schema` beats the control def's
`schema`** for that step. Give the def a sensible default schema; override per
step where a step needs a stricter rule.

## The embedding ladder

1. **Control step** — a full step whose body is the control (`controlStep`).
2. **Conversation-embedded control** — list a control in a conversation step's
   `controls`, as an id or `{ control, path }` to give it its own value path
   (parity with control steps).
3. **Field group** — embed a group of form fields in an app form.
   `AccountFieldGroup` is the worked exemplar (built on
   `withOnboardingFieldGroup`); there is no generic group builder.

## Router sync

Deep-linking steps to the URL is an app recipe, not a library feature — there is
no router peer dependency. The demo's `apps/demo/src/router-sync.ts`
(`useWizardRouterSync`) is the reference: two-way sync between the machine's
current step and a `?step=` search param, driving `machine.goTo` from the URL
and `navigate` from `next()`/`back()`.
