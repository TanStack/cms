# Onboarding integration skill (agent-facing)

A build-with-this-library reference for coding agents. Terse by design — each
section links the full guide. If you are generating code against
`@tanstack/onboarding`, this is the fast path; the styling contract at the
bottom is authoritative.

## Shape

- `@tanstack/onboarding-core` — headless machine, flow builders, types.
- `@tanstack/react-onboarding` — TanStack Form fields, wizard, controls. Chat UI
  is the `@tanstack/react-onboarding/chat` subpath. Optional starter styles at
  `@tanstack/react-onboarding/styles.css`.
- `@tanstack/onboarding-ai` — provider-neutral conversation seam (no AI SDK
  dependency).

Define flows at **module scope**. `field.required` is a UI hint only — put
requiredness in schemas. See [Defining flows](./defining-flows.md).

## Wizard: two configurations

```tsx
<OnboardingWizard flow={flow} options={{ onComplete }} />   // internal
<OnboardingWizard machine={useOnboarding(flow, options)} /> // external
```

No `children` config. Headless: `useOnboarding` + `<OnboardingProvider>` +
`<OnboardingStepView>`. Copy via `labels` (i18n). Intercept via `onFormSubmit` /
`onControlContinue`. [The wizard](./the-wizard.md).

## Controls

Pair with `onboardingControl(def, component)` (ties `TValue`). Register `.def`
on the machine (`options.controls`) and `.component` on the wizard (`controls`
map). A referenced control with no component throws in dev. Step `schema` beats
control `schema`. [Controls & embedding](./controls-and-embedding.md).

## Persistence (app-owned)

Core stores nothing. Machine options: `onSave(snapshot)` (coalesced),
`onCancel(snapshot)` (via `machine.cancel()`), `onComplete(values)`,
`initialSnapshot` (supersedes `initialValues`). Snapshot has a `version`;
mismatches are discarded, not migrated. Password / `persist:false` fields are
stripped from the snapshot and `getFlowState()`.
[Persistence & resume](./persistence-and-resume.md).

## AI

Conversation steps take an injected `OnboardingAiProvider`. In the browser use
`createRemoteOnboardingProvider({ call })` → server function; tools run locally.
`runOnboardingTurn` loops tool calls. Approval seam: `requireApprovalFor` +
`onApproval` (denial is a readable result). The ai package ships no SDK binding
— the TanStack AI example lives in the demo.
[Conversation & AI](./conversation-and-ai.md).

## Styling contract

The react package emits exactly these classes and attributes. Target them, or
import the starter (`@tanstack/react-onboarding/styles.css`) and override via
the `--onboarding-*` CSS variables. Full detail in [Styling](./styling.md).

Classes: `onboarding-wizard`, `onboarding-wizard-progress`,
`onboarding-progress-steps`, `onboarding-progress-step` (`aria-current="step"`
on active), `onboarding-wizard-nav`, `onboarding-secondary`,
`onboarding-complete`, `onboarding-form-step`, `onboarding-control-step`,
`onboarding-chat-step`, `onboarding-field`, `onboarding-control`,
`onboarding-issues`, `onboarding-chat-log`, `onboarding-chat-empty`,
`onboarding-chat-bubble`, `onboarding-chat-user`, `onboarding-chat-assistant`,
`onboarding-chat-composer`.

Error channels (base + modifier): `onboarding-error` with
`onboarding-error-field` / `onboarding-error-step` / `onboarding-error-flow` /
`onboarding-error-chat`.

Attributes: `data-onboarding-flow`, `data-onboarding-step`,
`data-onboarding-step-type`, `data-onboarding-status` (wizard root),
`data-onboarding-control` (control wrapper), `data-role` (chat bubble).
`className` passes through to the wizard root and the form/control/chat
containers.
