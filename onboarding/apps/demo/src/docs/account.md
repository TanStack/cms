## Account setup

A **form step** collects identity fields. `accountFields()` supplies the standard email, password and name fields, each validated by its own Zod schema, and `seed` pre-fills them from the signed-in user. The step's `submit` names an adapter, `demo.createAccount`, instead of calling an API itself, so the flow stays plain data and the app decides what submitting means.

<!-- @source flows/account.ts -->

### Mounting the wizard

`OnboardingWizard` takes the flow, a chat provider and options. `seedContext` feeds the flow's `seed`, `submits` maps adapter names to functions, and `onComplete` receives the final values. The same component renders all three variants.

<!-- @source demo-wizard.tsx -->
