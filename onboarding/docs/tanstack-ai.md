# Live LLM with TanStack AI

`@tanstack/onboarding-ai` stays optional and framework-neutral — it is an
**optional peer** of `@tanstack/react-onboarding`, and the chat UI ships from
the `@tanstack/react-onboarding/chat` subpath, so form-only apps never install
it. A conversation step talks to an `OnboardingAiProvider`. Each model round,
the provider gets the system prompt, the conversation, and the allowed tools,
and returns assistant text plus tool calls. `runOnboardingTurn` executes those
tool calls against the wizard machine **in the browser**, then calls the
provider again until the model stops calling tools.

For a live model, split that provider across the network:

- **Browser:** `createRemoteOnboardingProvider({ call })` serializes each
  round to JSON and hands it to any async function. This is a package export.
- **Server:** a handler that runs the round through your AI SDK and returns the
  model's tool calls without executing them. The package is **provider-neutral**
  — it ships no AI SDK binding and compiles without `@tanstack/ai`. The TanStack
  AI binding (`generateWithTanstackAi`, `createTanstackAiOnboardingHandler`,
  `runOnboardingChat`, `bindOnboardingServerTools`) lives as a **reference
  example** in the demo (`apps/demo/src/onboarding-tanstack-ai.ts`) — copy it, or
  write your own against any SDK.

The adapter and API key only ever exist on the server.

## What the model sees

- **Field descriptions are LLM-facing.** Each form field's `description` is
  compiled into a `Fields:` section of the system prompt (built by
  `buildOnboardingSystemPrompt`), so the model knows what a field means when it
  decides what to fill via `set_field`. This is the one place `field.description`
  reaches the model.
- **Redacted live state.** The model's view of collected values comes from
  `machine.getFlowState()` (sent as runtime context and returned by the
  `get_flow_state` tool). It redacts the non-persisted set — `inputType:
  'password'` fields and anything with `persist: false` — so secrets never reach
  the model, mirroring what the persistence snapshot strips.

## Recommended setup (TanStack Start)

```bash
pnpm add @tanstack/ai @tanstack/ai-anthropic   # or @tanstack/ai-openai, …
```

```ts
// src/onboarding.functions.ts
import { createServerFn } from '@tanstack/react-start'
import { parseOnboardingGenerateRequest } from '@tanstack/onboarding-ai'
// The TanStack AI binding is a reference example you copy into your app (the
// demo keeps it at src/onboarding-tanstack-ai.ts) — it is not a package export.
import { generateWithTanstackAi } from './onboarding-tanstack-ai'

export const onboardingGenerate = createServerFn({ method: 'POST' })
  .validator(parseOnboardingGenerateRequest)
  .handler(async ({ data }) => {
    const { anthropicText } = await import('@tanstack/ai-anthropic')
    return generateWithTanstackAi(data, {
      adapter: anthropicText('claude-sonnet-4-6'),
    })
  })
```

```tsx
// in your component
import { OnboardingWizard } from '@tanstack/react-onboarding'
import { OnboardingChatStep } from '@tanstack/react-onboarding/chat'

const provider = useMemo(
  () =>
    createRemoteOnboardingProvider({
      call: (data, { signal }) => onboardingGenerate({ data, signal }),
    }),
  [],
)

return (
  <OnboardingWizard
    flow={productSetup}
    conversation={(step, machine) => (
      <OnboardingChatStep step={step} machine={machine} provider={provider} />
    )}
  />
)
```

The wizard takes the chat renderer by **injection** (`conversation` prop), so
the base `@tanstack/react-onboarding` import never pulls in the AI stack.

`ANTHROPIC_API_KEY` is read by the adapter on the server. Start loads `.env`
and `.env.local` from the app root in dev.

Keep the adapter import **inside** `.handler()`. The Start compiler strips
handler bodies from the client bundle, so anything imported there stays
server-only. A top-level `anthropicText(...)` in this file would end up in the
client bundle.

The demo (`onboarding/apps/demo/src/onboarding.functions.ts` and
`model.server.ts`) picks Anthropic, then OpenAI, from the environment and falls
back to the scripted provider when neither key is set. The active provider is
shown at the bottom of `/product`.

## Other servers

The seam is plain JSON, so any HTTP endpoint works:

```ts
import {
  createTanstackAiOnboardingHandler,
  parseOnboardingGenerateRequest,
} from '@tanstack/onboarding-ai'
import { openaiText } from '@tanstack/ai-openai'

const handler = createTanstackAiOnboardingHandler({
  adapter: openaiText('gpt-5-mini'),
})

export async function POST(request: Request) {
  const body = parseOnboardingGenerateRequest(await request.json())
  return Response.json(await handler(body, { signal: request.signal }))
}

// browser
createRemoteOnboardingProvider({
  call: async (data, { signal }) =>
    (await fetch('/api/onboarding', { method: 'POST', body: JSON.stringify(data), signal })).json(),
})
```

## API

Package exports (`@tanstack/onboarding-ai`) — the provider-neutral seam:

| Export | Side | What it does |
| --- | --- | --- |
| `createRemoteOnboardingProvider({ call })` | browser | `OnboardingAiProvider` that sends `OnboardingGenerateRequest` to `call` |
| `runOnboardingTurn({ machine, provider, … })` | browser | Loops tool calls against the machine; honors the approval seam |
| `assembleOnboardingSystemPrompt(machine, allowlist?)` / `assembleOnboardingMessages(history, userMessage)` | either | The one shared prompt/history assembly |
| `parseOnboardingGenerateRequest(input)` | server | Validates an untrusted request body (shape + size caps) |
| `parseOnboardingGenerateResponse(value)` | either | Normalizes any `generate()` result into the JSON wire shape |

TanStack AI binding — a **reference example in the demo**
(`apps/demo/src/onboarding-tanstack-ai.ts`), not a package export:
`generateWithTanstackAi`, `createTanstackAiOnboardingHandler`,
`runOnboardingChat`, `bindOnboardingServerTools`, `loadTanstackAi`.

```ts
type OnboardingGenerateRequest = {
  system: string
  messages: Array<ChatMessage> // user / assistant (+ toolCalls) / tool (+ toolCallId)
  tools: Array<{ name: string; description: string; inputSchema: JSONSchema }>
}
type OnboardingGenerateResponse = {
  message: string
  toolCalls?: Array<{ id?: string; name: string; arguments?: JsonObject }>
}
```

Tool `parameters` written as Zod (or any Standard JSON Schema) are converted to
JSON Schema in the browser before they're sent. App tools write values through
`ctx.setValue` / `ctx.setValues` (see [tool authoring](./tool-authoring.md)).

## Protect the endpoint

The server function is a public endpoint that spends your API key, and the
client supplies the system prompt and conversation. Before shipping:

- Gate it with your auth middleware.
- Rate-limit it.
- Consider rebuilding the system prompt on the server from the flow definition.

`parseOnboardingGenerateRequest` caps message count, tool count, and payload
size, but it is not an authorization layer.

## Known limitation: no streaming

`generateWithTanstackAi` consumes the `@tanstack/ai` chunk stream on the
server, but buffers it into a single JSON `OnboardingGenerateResponse` — the
remote seam is plain request/response, so assistant text arrives all at once
rather than token by token. A streaming variant of the seam may come later;
until then, expect a short pause instead of incremental text in chat steps.

## Known limitation: persisted chat is not field-redacted

The persistence snapshot strips field values marked non-persistable (password
fields, and anything with `persist: false`) from `values`, but the conversation
transcript (`chat`, kept on the machine so it survives remount/restore) is
stored verbatim — including raw user text, assistant tool calls, and tool
results. If a flow both persists chat and could elicit sensitive input in a
conversation step, treat the transcript as sensitive: avoid allowlisting
`set_field` for non-persistable paths in persisted chat steps, and don't ask
users for secrets in conversation. Field-level redaction of the transcript is
not performed.

## Known limitation: async schema validation runs eagerly

Async Standard Schemas are supported (B7): `machine.validate()` is async and
the Form adapter routes async schemas to `onChangeAsync` (debounced). But
because a Standard Schema's asynchronicity can't be detected without running
it, the synchronous fast-paths (`canAdvance()`, `getFlowState().requiredNext`,
and the Form `onChange` gate) invoke the schema and discard any returned
promise. For an async field schema this means the validation fires eagerly
(undebounced, result ignored) in addition to the debounced `onChangeAsync`
run, and a rejecting async schema surfaces as an unhandled rejection. No
bundled flow ships an async field schema; if you add one, prefer a cheap
synchronous `onChange` check plus an explicit `onChangeAsync` for the
server-backed rule. Relatedly, overlapping async `validate()` calls are
last-write-wins (no sequencing token), so a value changed mid-validation can
publish issues computed against the superseded value.

## Tool approval

A tool can require approval before it runs — `complete_flow` is the motivating
case. Mark tools via the turn's `requireApprovalFor` (system tools included) or
a tool def's `requiresApproval`, and handle it with `onApproval`. A denial is a
**readable tool result**, never a throw, so the model can adapt. Both runners
honor the same seam (the helpers `toolRequiresApproval` / `resolveToolApproval`
/ `approvalDeniedResult` are exported). See
[Conversation & AI](./conversation-and-ai.md#approval-seam).

## `set_field` validates the value

When a field declares a schema, the `set_field` system tool validates the value
at write time. On failure the write does not land and the tool result carries
the issues as readable text — not a throw, not a hard block on the conversation.

## Server-only shortcut: `runOnboardingChat`

When the machine itself lives on the server (scripts, tests, a server-driven
flow), skip the seam with `runOnboardingChat({ machine, adapter, userMessage })`
— it binds the onboarding tools as `@tanstack/ai` server tools and lets TanStack
AI own the loop. This lives in the **demo reference binding**
(`apps/demo/src/onboarding-tanstack-ai.ts`), not the package.

The `@tanstack/ai` adapter exists **only** on the server path. Browser surfaces
(`OnboardingWizard`, `OnboardingChatStep`, `runOnboardingTurn`) take a
`provider` only — use `createRemoteOnboardingProvider` so the provider SDK and
API key never reach the client bundle.
