# The wizard

`OnboardingWizard` has exactly **two configurations** — nothing else:

```tsx
// Internal: the wizard owns the machine.
<OnboardingWizard flow={flow} options={{ onComplete }} />

// External: you own the machine (from useOnboarding), e.g. to also drive
// router/URL sync from the same instance.
const machine = useOnboarding(flow, { onComplete })
<OnboardingWizard machine={machine} />
```

There is no `children` render-prop configuration — it was removed (it silently
dropped sibling props). For render-your-own, use the headless pattern below.

Define `flow` at **module scope** (see [Defining flows](./defining-flows.md)) so
the machine keeps its identity across renders.

## Headless pattern

Compose the pieces directly:

```tsx
import {
  useOnboarding,
  OnboardingProvider,
  OnboardingStepView,
} from '@tanstack/react-onboarding'

function MyWizard() {
  const machine = useOnboarding(flow, options)
  return (
    <OnboardingProvider controls={{ 'sports.teamPicker': TeamPicker }}>
      {/* your own chrome / progress / nav here */}
      <OnboardingStepView machine={machine} conversation={renderChat} />
    </OnboardingProvider>
  )
}
```

`OnboardingStepView` is the step dispatch + completion switching extracted from
the wizard: machine in, the right renderer out (form / control / conversation
via the injected `conversation` renderer / completion view). Render it inside an
`<OnboardingProvider>` so control components resolve.

## Labels (i18n)

All wizard copy lives behind a `labels` prop — an app-supplied bag of strings
with the current English set as `defaultOnboardingLabels`. Drop in a localized
set whole; the seam is string injection (no i18n library).

```tsx
<OnboardingWizard flow={flow} labels={{ back: 'Zurück', continue: 'Weiter' }} />
```

Keys: `back`, `skip`, `continue`, `working`, `completeTitle`, `completeBody`,
`restart`, `stepStatus(current, total, title?)`, `missingConversationRenderer`.
A step's `submitLabel` still overrides the continue label for that step.

## Submit interception

The wizard forwards step-level interception (post-validation, pre-advance) for
both step kinds — you own advancing when you intercept:

```tsx
<OnboardingWizard
  flow={flow}
  onFormSubmit={(step, machine) => machine.next({ skipStepValidation: true })}
  onControlContinue={(step, machine) => machine.next()}
/>
```

## Progress, styling

The progress header reads `state.stepIndex` / `state.totalSteps` (cheap derived
fields) — `getFlowState()` is no longer called per render. `className` passes
through to the wizard root and the form/control/chat step containers. See
[Styling](./styling.md) for the full class/attribute contract.
