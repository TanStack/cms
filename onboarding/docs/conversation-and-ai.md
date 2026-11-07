# Conversation & AI

`@tanstack/onboarding-ai` is the **provider-neutral seam** for conversation
steps: the `OnboardingAiProvider` contract, the remote JSON seam, tool
execution, and one prompt/history assembly. Any AI handler can back it — the
package never imports an AI SDK, so it compiles and tests without `@tanstack/ai`
installed. See the deeper walkthrough in [TanStack AI](./tanstack-ai.md).

## The provider seam

A conversation step talks to an `OnboardingAiProvider`. In the browser, back it
with a server function via `createRemoteOnboardingProvider({ call })`; tools
still execute locally against the machine, so API keys stay server-side.
`parseOnboardingGenerateRequest` / `parseOnboardingGenerateResponse` validate
the JSON across the hop.

`runOnboardingTurn({ machine, provider, userMessage, … })` loops tool calls
against the machine until the model stops calling tools.

## One prompt/history assembly

Every runner builds the system prompt and message list through a single module —
so runner choice is transport-only and the two can never drift:

- `assembleOnboardingSystemPrompt(machine, toolAllowlist?)` — base prompt +
  field guide + runtime `getFlowState()` + step prompt, with the tool section
  built from the **filtered** allowed tools (F8.2 — prompt and offered tools
  always agree).
- `assembleOnboardingMessages(history, userMessage)` — prior history (system
  messages dropped, tool messages kept) + the new user message.

## Approval seam

A tool can require approval before it runs — `complete_flow` is the motivating
case. Mark tools via the turn's `requireApprovalFor` (works for system tools
too) or a tool def's `requiresApproval`. The runner pauses and asks through
`onApproval`; a denial is a **readable tool result**, never a throw, so the
model can adapt.

```ts
await runOnboardingTurn({
  machine,
  provider,
  userMessage,
  requireApprovalFor: ['complete_flow'],
  onApproval: ({ call }) => confirm(`Run ${call.name}?`),
})
```

Without an `onApproval` handler, a gated tool is denied. The helpers
(`toolRequiresApproval`, `resolveToolApproval`, `approvalDeniedResult`) are
exported so any runner can honor the same seam.

## `set_field` validates the value

When a field declares a schema, `set_field` validates the value at write time.
On failure the write **does not land** and the tool result carries the issues as
readable text — not a throw, not a hard block. Writes are still constrained to
paths the flow declares writable.

## Connecting a non-TanStack-AI handler

Any async function that answers one model round can back the provider. A
Vercel-AI-shaped handler, in spirit:

```ts
const provider = createRemoteOnboardingProvider({
  call: async ({ system, messages, tools }, { signal }) => {
    const res = await myServerFn({ system, messages, tools, signal })
    return { message: res.text, toolCalls: res.toolCalls }
  },
})
```

The worked example stays TanStack AI — its binding
(`generateWithTanstackAi`, `createTanstackAiOnboardingHandler`,
`runOnboardingChat`, `bindOnboardingServerTools`) lives in the demo as a
reference example (`apps/demo/src/onboarding-tanstack-ai.ts`), not in the ai
package.

## Known limitations (kept honest)

- **No streaming** — the remote seam is request/response; assistant text arrives
  all at once.
- **Transcript is verbatim and unbounded** — the conversation transcript is kept
  on the machine and rides along in the snapshot un-redacted (field values are
  stripped, chat is not). Under the hooks model the app holds it via `onSave`
  and owns retention — don't elicit secrets in persisted chat, and don't
  allowlist `set_field` for non-persistable paths in persisted chat steps.
