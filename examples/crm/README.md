# Agentic Personal CRM (`examples/crm`)

An agentic personal CRM built on **TanStack CMS**, **TanStack Start**, **TanStack DB**, **TanStack Search**, and **TanStack AI**.

Designed around a single non-negotiable rule: **recall people by what they do (`headline`), not by an alphabetical list of names** — with deep-snoop public-web enrichment, per-field provenance (`personSource`), a read-only `/ask` Q&A chat, and a hosted MCP endpoint (`/api/mcp`) where every agent write stages into `/review`.

## Running the Example

```bash
pnpm --filter crm dev
```

Open `http://localhost:3024`:

- **`/people`** — Faceted search by what they do, priority tier, organisation, tags, interests, and enrichment status. Quick-add bar triggers a deep snoop.
- **`/people/$id`** — Person card leading with photo + what they do, conference talks + Jack's hook, interaction timeline + one-tap **Log interaction**, deep-snoop Markdown notes, **Enrich (Deep Snoop)** / **Refresh diff** buttons, and a per-field provenance table (`personSource`).
- **`/events/ai-coding-summit-2026`** — Conference target map grouped by tier (`tier-1`, `tier-2`, `tier-3`, `unranked`) with talked-with checkmarks and the **Import Speaker-Map Markdown** governance demo (`import_people` op).
- **`/ask`** — Read-only Q&A assistant (`actor: 'crm-chat'`, read ops only, no web access). Answers with cited cards or an honest *"Not in the CRM yet"* with **Snoop the web for this** and **Add a note** buttons.
- **`/stale`** — Hygiene queue: people in `needs-disambiguation` (same-name stops) and cards enriched >90 days ago.
- **`/review`**, **`/agent`**, **`/content`** — Built-in TanStack CMS admin routes.

## Environment Variables

```bash
# Optional AI model for /agent, /ask, and deep-snoop enrichment
ANTHROPIC_API_KEY=sk-ant-...

# Search + extraction provider for deep-snoop enrichment (default: exa)
SEARCH_PROVIDER=exa          # 'exa' | 'tavily'
EXA_API_KEY=...              # Exa neural search + contents ($10 free credit)
TAVILY_API_KEY=...           # Optional Tavily fallback / bake-off comparison

# Hosted MCP keys (/api/mcp requires auth even on localhost)
CRM_MCP_READ_KEY=crm-read-only-dev-key   # Maps to role 'agent-reader' (read ops only)
CRM_MCP_KEY=crm-write-dev-key            # Maps to role 'author' (read + stage writes)
```

> **Budget enforcement note:** In v1, Quick ($0.10), Deep ($1.00), and Refresh ($0.25) budgets are enforced deterministically via per-run search, URL-extract, and `maxIterations` call caps in `src/enrich/search-provider.ts` (`DEPTH_BUDGETS`). Exact provider dollar metering is deferred.

## Private Seed Data (Dogfood Mode)

The repo ships a fictional-but-plausible seed in `src/seed.ts`. To use your real contacts privately without ever committing them, create `examples/crm/src/seed.private.ts` (gitignored):

```ts
import type { SeedStore } from '@tanstack/cms-core'

export const privateSeed: SeedStore = {
  documents: {
    person: {
      // ...your private contacts
    },
  },
}
```

## Search Provider Bake-Off (Exa vs. Tavily)

Run the 10-person bake-off (with Sunil Pai as subject #1):

```bash
pnpm --filter crm bakeoff
```

Writes `bakeoff/latest.json` and `bakeoff/README.md`.

## Connecting External Agents via Hosted MCP (`/api/mcp`)

`/api/mcp` requires authentication (`mcp.requireAuth: true`). Two role-scoped keys are configured in `src/cms.config.ts`:

1. **Read-only key (`CRM_MCP_READ_KEY`)** → role `agent-reader` (`['content.read', 'agent.use']`). Its `tools/list` response contains **only read tools** — safe to hand to any agent.
2. **Full agent key (`CRM_MCP_KEY`)** → role `author`. Can read and stage writes into `/review`.
3. **Per-agent actor attribution (`x-cms-agent`)**: pass `"x-cms-agent": "cursor"` or `"claude-desktop"` in headers and staged writes appear in `/review` and the audit log as `mcp:cursor` or `mcp:claude-desktop`.

Example `.cursor/mcp.json` or Claude Desktop config:

```json
{
  "mcpServers": {
    "personal-crm": {
      "url": "http://localhost:3024/api/mcp",
      "headers": {
        "Authorization": "Bearer crm-read-only-dev-key",
        "x-cms-agent": "cursor"
      }
    }
  }
}
```

## Kody Integration (Spurt 6)

1. Expose the running CRM over HTTPS (e.g. `tailscale funnel 3024` or your private host) and register its MCP endpoint in Kody with the read-only key:

```ts
await kody.api.mcpServerAdd({
  name: 'crm',
  url: 'https://<your-crm-host>/api/mcp',
  bearerToken: process.env.CRM_MCP_READ_KEY,
})
```

2. Any Kody-connected agent can now query the CRM through Kody:

```ts
const people = await kody.mcp.crm.list_documents({
  collection: 'person',
  limit: 20,
})
```

3. The portable deep-snoop enrichment skill lives in [`./kody-package`](./kody-package) (`@tanstack/crm-snoop-skill`). Store `EXA_API_KEY` as a Kody secret; all enrichment writes stage back through the CRM's `/review` queue (never synced bidirectionally into Kody memory).
