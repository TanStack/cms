## Account setup

A **form step** collects identity fields. `accountFields()` supplies the standard email, password and name fields, each validated by its own Zod schema. The step's `submit` names an adapter, `demo.createAccount`, instead of calling an API itself, so the flow stays plain data and the app decides what submitting means.

<!-- @source flows/account.ts -->

### Mounting the wizard

The machine is created with `useOnboarding` and handed to `OnboardingWizard` via the `machine` prop (controlled mode), so the same instance can drive URL sync below. `initialValues` pre-fills the account fields from the signed-in user, `context` carries app context to each step's `when`, `submits` maps adapter names to functions, `onComplete` receives the final values, and the injected `conversation` renderer wraps `OnboardingChatStep` from `@tanstack/react-onboarding/chat` around a remote provider. The same component renders all three variants.

<!-- @source demo-wizard.tsx -->

### Syncing the step to the URL

Each wizard route validates a `?step=` search param with a zod schema, and `useWizardRouterSync` keeps it and the machine in lock-step: machine navigation pushes `navigate({ search })` entries (so the browser back button steps backward through the wizard), while URL changes — deep links, back/forward — call `machine.goTo`. Invalid step ids in the URL are rewritten in place.

<!-- @source router-sync.ts -->
