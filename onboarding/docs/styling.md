# Styling

`@tanstack/react-onboarding` ships no required styles — it emits a stable set of
classes and `data-*` attributes (the **styling contract** below) and an optional
starter stylesheet. Style the contract yourself, or import the starter and
override.

## Starter stylesheet

```ts
import '@tanstack/react-onboarding/styles.css'
```

Scoped strictly to the `onboarding-*` classes. It exposes a small set of CSS
custom properties for theming — set them anywhere above the wizard:

```css
:root {
  --onboarding-ink: #1c1914;
  --onboarding-muted: #5c5346;
  --onboarding-surface: #fffdf8;
  --onboarding-line: #d9d0c0;
  --onboarding-accent: #0f6e56;
  --onboarding-accent-ink: #e8fff6;
  --onboarding-accent-soft: #d9f3e9;
  --onboarding-error: #8a3b12;
  --onboarding-radius: 0.7rem;
  --onboarding-gap: 0.9rem;
}
```

The demo dogfoods it (`apps/demo/src/styles.css` imports the starter, then maps
its palette onto these variables).

## The contract — classes

| Class | Emitted by |
| --- | --- |
| `onboarding-wizard` | wizard root `<div>` |
| `onboarding-wizard-progress` | progress `<header>` |
| `onboarding-progress-steps` | progress `<ol>` |
| `onboarding-progress-step` | each progress `<li>` (gets `aria-current="step"` on the active one) |
| `onboarding-wizard-nav` | Back/Skip button row (and the completion nav) |
| `onboarding-secondary` | secondary buttons (Back, Skip, chat Continue) |
| `onboarding-complete` | completion view container |
| `onboarding-form-step` | form step `<form>` |
| `onboarding-control-step` | control step `<section>` |
| `onboarding-chat-step` | chat step `<section>` |
| `onboarding-field` | a field's `<label>` wrapper |
| `onboarding-control` | control wrapper `<div>` (carries `data-onboarding-control`) |
| `onboarding-issues` | machine/flow issue `<ul>` (control & conversation steps) |
| `onboarding-chat-log` | chat transcript container |
| `onboarding-chat-empty` | empty-transcript placeholder |
| `onboarding-chat-bubble` | a chat message (carries `data-role`) |
| `onboarding-chat-user` / `onboarding-chat-assistant` | role modifier on the bubble |
| `onboarding-chat-composer` | chat input row |

### Error channels

Errors use one base class plus a per-channel modifier, so you can target all
errors or one layer:

| Class | Channel |
| --- | --- |
| `onboarding-error onboarding-error-field` | field-level (a field's own errors) |
| `onboarding-error onboarding-error-step` | step-level (a form step's `schema`) |
| `onboarding-error onboarding-error-flow` | machine/flow-level (`state.error`) |
| `onboarding-error onboarding-error-chat` | a chat step's local error |

The chat error joins the scheme rather than borrowing the machine token.

## The contract — attributes

| Attribute | Where | Value |
| --- | --- | --- |
| `data-onboarding-flow` | wizard root, completion view | the flow `id` |
| `data-onboarding-step` | wizard root | the current step `id` |
| `data-onboarding-step-type` | wizard root | `form` / `control` / `conversation` |
| `data-onboarding-status` | wizard root | machine status, or `complete` |
| `data-onboarding-control` | control wrapper | the control `id` |
| `data-role` | chat bubble | `user` / `assistant` |

`data-onboarding-status` is the real state discriminator — there is no
kind-like attribute; step **type** is the discriminator.

## `className` passthrough

`className` passes through to the wizard root (`OnboardingWizard`) and to the
form-step `<form>`, control-step `<section>`, and chat-step `<section>`.
