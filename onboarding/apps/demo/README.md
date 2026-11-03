# onboarding-demo

TanStack Start dogfood app for incubating `@tanstack/onboarding`. Travels with a
future repo extract — CMS banners (PRM / Data) are separate consumers.

## Run

```bash
pnpm --filter onboarding-demo dev
```

Open http://localhost:5199

The `/product` chat uses a live model when `.env.local` in this folder sets
`ANTHROPIC_API_KEY`. If it doesn't, the chat uses `OPENAI_API_KEY`, and if
neither key is set it falls back to the scripted provider. The active provider
is shown under the wizard. See
[`../../docs/tanstack-ai.md`](../../docs/tanstack-ai.md) for the server-function
wiring.

## Routes (variants)

| Path       | What it shows                                           |
| ---------- | ------------------------------------------------------- |
| `/`        | Overview of the three flows                             |
| `/account` | Account setup — TanStack Form fields + submit adapter   |
| `/product` | Product setup — scripted LLM chat + team picker control |
| `/merged`  | Merged canned sections — namespaces + scoped `validate` |

```bash
pnpm --filter onboarding-demo test:lib
```
