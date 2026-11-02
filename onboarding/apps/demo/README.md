# onboarding-demo

TanStack Start dogfood app for incubating `@tanstack/onboarding`. Travels with a
future repo extract — CMS banners (PRM / Data) are separate consumers.

## Run

```bash
pnpm --filter onboarding-demo dev
```

Open http://localhost:5199

## Routes (variants)

| Path | What it shows |
| --- | --- |
| `/` | Overview of the three flows |
| `/account` | Account setup — TanStack Form fields + submit adapter |
| `/product` | Product setup — scripted LLM chat + team picker control |
| `/merged` | Merged canned sections — namespaces + scoped `validate` |

```bash
pnpm --filter onboarding-demo test:lib
```
