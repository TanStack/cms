## Product setup

Product setup runs on its own, after account setup or much later. Its first step is a **conversation step**: the user chats, and the model fills in `interests` by calling tools. The second is a **control step** that renders a custom React control.

<!-- @source flows/product.ts -->

`setInterestsTool` is an app tool, passed to the machine through `options.tools` — tools are instance-scoped, there is no global registry. The model sees its name, description and Zod parameters as JSON Schema, arguments are validated against that schema before `execute` runs, and `execute` writes them into the wizard state with `ctx.setValue`. A step opts into tools by name. `set_field` is one of the built-in system tools, alongside `validate` and `advance_step`.

### A custom control

`teamPickerControl` declares the control's value schema and an optional tool, so the model can pick favorite teams too. It goes to the machine via `options.controls`, and the React component is keyed by the same id in the wizard's `controls` prop.

<!-- @source controls/team-picker.ts -->

<!-- @source controls/team-picker-ui.tsx -->

### Calling the model from the server

The wizard runs the turn loop in the browser, but each model round goes through a TanStack Start server function. `createRemoteOnboardingProvider` sends the system prompt, the history and the tool specs; the server answers with the model's reply and tool calls, and the browser runs those tools against the wizard state.

<!-- @source onboarding-provider.ts -->

<!-- @source onboarding.functions.ts -->

The handler imports the model code lazily, so API keys and adapters never reach the client bundle. `generateWithTanstackAi` turns any `@tanstack/ai` text adapter into one model round. With no key set, the demo falls back to a scripted provider.

<!-- @source model.server.ts -->
