# Validation

TanStack Form is the **surface of record** for a mounted form step: while the
step is on screen, Form owns field state, field-level validation, and error
display (field `meta.errors`, form `errorMap`). The machine does not re-validate
what Form just validated — the Form adapter advances with
`next({ skipStepValidation: true })`.

Core still validates, everywhere Form is not mounted (headless, AI, completion):

- **field schemas** — a field's declared `schema` (read-only and schemaless
  fields validate to nothing; `required` is not consulted);
- **step `schema`** — a form step's cross-field Standard Schema (password
  confirmation, etc.);
- **control steps** — a non-empty check plus the step `schema` (or the control
  def's `schema`);
- **conversation `collect`** — the step's collect schema;
- **flow-level `schema`** — validated against the whole values object at
  **completion** (`completeFlow()` / the last `next()`), its issues merged into
  the completion result.

## Async and the sync fast-path

`machine.validate(options?)` is **async** — it awaits async Standard Schemas
(e.g. Zod `.refine(async …)`). It defaults to the whole flow; pass
`{ namespace }` to scope it (see [Namespaces](./namespaces.md)) or
`{ currentStep: true }` for just the current step.

`machine.canAdvance()` is the **synchronous** fast-path for UI gating — it
checks only synchronous issues on the current step. `next()` / `completeFlow()`
run the full async validation and are authoritative.

```ts
if (machine.canAdvance()) enableContinueButton()   // cheap, sync
const result = await machine.validate()            // authoritative, async
```

### Known limitation: async schemas run eagerly in sync paths

A Standard Schema's asynchronicity can't be detected without running it, so the
synchronous fast-paths (`canAdvance()`, `getFlowState().requiredNext`, the Form
`onChange` gate) invoke an async field schema and discard the promise — it fires
eagerly (undebounced, result ignored) alongside the debounced async run. No
bundled flow ships an async field schema; if you add one, prefer a cheap sync
`onChange` check plus an explicit async rule.
