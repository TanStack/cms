# Live LLM with TanStack AI

`@tanstack/onboarding-ai` stays optional and framework-neutral. A conversation
step talks to an `OnboardingAiProvider`. Each model round, the provider gets the
system prompt, the conversation, and the allowed tools, and returns assistant
text plus tool calls. `runOnboardingTurn` executes those tool calls against the
wizard machine **in the browser**, then calls the provider again until the
model stops calling tools.

For a live model, split that provider across the network:

- **Browser:** `createRemoteOnboardingProvider({ call })` serializes each
  round to JSON and hands it to any async function.
- **Server:** `generateWithTanstackAi(request, { adapter })` runs the round
  through `@tanstack/ai` `chat()` with your text adapter and returns the
  model's tool calls without executing them.

The adapter and API key only ever exist on the server.

## Recommended setup (TanStack Start)

```bash
pnpm add @tanstack/ai @tanstack/ai-anthropic   # or @tanstack/ai-openai, …
```

```ts
// src/onboarding.functions.ts
import { createServerFn } from '@tanstack/react-start'
import {
  generateWithTanstackAi,
  parseOnboardingGenerateRequest,
} from '@tanstack/onboarding-ai'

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
const provider = useMemo(
  () =>
    createRemoteOnboardingProvider({
      call: (data, { signal }) => onboardingGenerate({ data, signal }),
    }),
  [],
)

return <OnboardingWizard flow={productSetup} provider={provider} />
```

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

| Export | Side | What it does |
| --- | --- | --- |
| `createRemoteOnboardingProvider({ call })` | browser | `OnboardingAiProvider` that sends `OnboardingGenerateRequest` to `call` |
| `generateWithTanstackAi(request, { adapter, modelOptions? })` | server | One model round via `chat()`; returns `OnboardingGenerateResponse` |
| `createTanstackAiOnboardingHandler({ adapter })` | server | Same, as a reusable `OnboardingGenerateHandler` |
| `parseOnboardingGenerateRequest(input)` | server | Validates an untrusted request body (shape + size caps) |
| `parseOnboardingGenerateResponse(value)` | either | Normalizes any `generate()` result into the JSON wire shape |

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

## Server-only shortcut: `runOnboardingChat`

When the machine itself lives on the server (scripts, tests, a server-driven
flow), skip the seam. `runOnboardingChat({ machine, adapter, userMessage })`
binds the onboarding tools as `@tanstack/ai` server tools, and TanStack AI owns
the whole loop. `runOnboardingTurn({ adapter })` delegates to it. Never pass an
`adapter` to `<OnboardingWizard>` in the browser, because that ships the
provider SDK and needs the key client-side.
