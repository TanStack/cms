# onboarding-demo

Standalone dogfood app for incubating `@tanstack/onboarding`. Travels with a
future repo extract — CMS banners are later consumers, not this app.

## Run

```bash
pnpm --filter onboarding-demo dev
```

Open http://localhost:5199

## What it shows

- **Account setup** — TanStack Form fields + submit adapter
- **Product setup** — scripted LLM chat (no API key) + team picker control
- **Merged sections** — canned namespaces + whole-flow / scoped `validate`

```bash
pnpm --filter onboarding-demo test:lib
```
