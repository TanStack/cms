# onboarding-demo

Standalone dogfood consumer for the incubating `@tanstack/onboarding` packages.
This app is meant to **travel with a future repo extract** — CMS banners
(`app/prm`, `app/base`) remain later optional consumers, not the primary demo.

## Current spike

- Declares **account setup** and **product setup** flows
- Shows **merged** canned sections + namespaced `validate`
- Depends on `@tanstack/onboarding-core` + optional `@tanstack/onboarding-ai`
- UI shell / TanStack Form wiring TBD

```bash
pnpm --filter onboarding-demo test:lib
```
