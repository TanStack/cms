# Documentation & Knowledge Base — Documentation / knowledge base / help centre (class #7)

**Catalog id:** `documentation-kb` · **Status:** exists · **Audience:** both
**Banner app for this class:** none

## Use this when *(from catalog: useWhen)*

- product documentation versioned alongside software releases with hierarchical navigation
- a public support knowledge base or help centre where readers navigate search-first
- technical docs with code blocks and release-scoped search

## Do not use this when *(from catalog: doNotUseWhen)*

- unversioned help or FAQ pages inside a marketing site or blog — those ride along with #4 (themed-smb-site) or #5 (personal-blog)
- adding a help section into an already-running SaaS app — start from #3 (existing-app) and compose the docs pattern on top

## What this starter proves

- Seams: `S2`, `S6`
- Matrix stress cells: `Schema & Data`, `Canned Admin`, `Rendering`, `Search`, `Governance`

## Architecture snapshot

- Auth & actors: staff only
- Rendering: themed public (versioned docs hierarchy)
- Tenancy: single
- Transports used: REST, typed client, MCP
- Agent contracts used: /ask

## Scope

**In** *(from catalog: scopeIn)*

- two product versions of one small documentation set
- hierarchical sidebar navigation per version
- search across and within product versions
- versioned-schema propagation stress (S2)

**Deliberately out** *(from catalog: scopeOut)*

- API reference codegen pipelines
- community forum or support ticketing system
- authoring niceties beyond what release versioning forces

## Requires *(from catalog: requires)*

- database
- search provider

## Run it

```bash
pnpm install
pnpm --filter starter-documentation-kb dev
```

## Acceptance tests

Acceptance instance for seams: `S2`, `S6`.

```bash
pnpm --filter starter-documentation-kb test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
