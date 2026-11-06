---
title: Use TanStack CMS Headlessly
id: headless
order: 6
description: "Use TanStack CMS as a backend with no site of its own: one schema and one operations registry served identically over the HTTP API, the typed client, and MCP — with the headless-api starter, REST calls, @tanstack/cms-client, and agent tools."
keywords:
  - tanstack cms
  - tutorial
  - headless
  - http api
  - createCmsClient
  - mcp
  - seam s5
  - operations registry
---

You want the content store and nothing else: structured content served to a web app you already have, a mobile app, a script, and an AI agent — with no CMS site, no canned admin, and no public rendering. The deliverable is a contract.

That contract is one operations registry. The HTTP API, the typed client, and the MCP server are three transports over the *same* operations, with the same validation, the same actor checks, the same governance, and the same error shapes (seam [S5](../architecture/seams#s5-api--mcp--client--one-headless-contract-three-transports--high)). This tutorial runs all three against the same schema so you can see the parity — and know what to test when you rely on it.

## 1. Run the headless starter

The `headless-api` starter (class #1) is a bare Node HTTP server over `@tanstack/cms-api/http` — no Start app, no routes for humans:

```bash
pnpm install
pnpm --filter starter-headless-api dev   # http://localhost:3031
```

Its schema is a single `contentItem` collection (`title`, `channel`, `priority`, `body`, `published`). The three transports below all run against it unchanged. To headless-enable an existing CMS app instead, skip the starter: your app already mounts `/api/cms/v1` and `/api/mcp` — just don't link anyone to the pages.

## 2. Transport one: the HTTP API directly

Operations are `POST /api/cms/v1/ops/<name>` with a JSON body; the starter maps an `x-cms-role` header to an actor for these examples (a real deployment maps an API key — see step 5):

```bash
# Create an item as an editor actor
curl -sS -X POST http://localhost:3031/api/cms/v1/ops/createDoc \
  -H "content-type: application/json" \
  -H "x-cms-role: editor" \
  -d '{"collection":"contentItem","id":"hello","doc":{"title":"Hello API","channel":"web","priority":1,"body":"Served headlessly.","published":true}}'

# Read the published items
curl -sS "http://localhost:3031/api/cms/v1/ops/listPublishedDocuments?input=%7B%22collection%22%3A%22contentItem%22%7D"
```

The full operation list, the catalog at `/api/cms/v1`, and the OpenAPI document at `/api/cms/v1/openapi.json` are covered in [Routes & HTTP Endpoints](../api/routes-and-endpoints). Non-TypeScript clients generate bindings from that OpenAPI document.

## 3. Transport two: the typed client

`@tanstack/cms-client` wraps the same operations with types inferred from your registered config. Collection handles cover the document workflow; `op()` reaches any operation by name:

```ts
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({
  baseUrl: 'http://localhost:3031',
  getAuthHeader: () => (process.env.CMS_API_KEY ? `Bearer ${process.env.CMS_API_KEY}` : undefined),
})

// Published reads are public; editing reads and writes need an actor with rights.
const { items, total } = await cms.collection('contentItem').published({ limit: 10 })
const one = await cms.op('getPublicDocument', { slugOrId: 'hello', preferred: ['contentItem'] })
console.log(`${items.length} of ${total}`, one?.collection)
```

Writes behave exactly as they do in the admin — because they are the same operations. Saving a published document creates a draft; a caller without publish rights gets a staged change back (`staged: true`) for the review queue; `expectedRevision` detects a stale edit; failures throw `CmsApiError` with a stable `code`:

```ts
import { CmsApiError, createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'http://localhost:3031' })
try {
  const result = await cms.collection('contentItem').save('hello', { title: 'Hello, again' }, { publish: true })
  console.log(result.staged ? 'Sent for review' : 'Published')
} catch (e) {
  if (e instanceof CmsApiError && e.code === 'CONFLICT') console.log('Someone else saved first')
  else throw e
}
```

For a live, writable TanStack DB collection instead of request/response calls, bind the client with `createCmsCollectionOptions()` from `@tanstack/cms-client/db` — see [Data Layer with TanStack DB](../architecture/data-layer).

## 4. Transport three: MCP

External agents get the same operations as tools, over the Streamable HTTP MCP server at `/api/mcp`:

```bash
curl -sS -X POST http://localhost:3031/api/mcp \
  -H "content-type: application/json" \
  -H "x-cms-role: editor" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

The tool list is generated from the operations registry and the schema — an agent sees the same fields your app does, validates the same way, and its writes are staged and attributed to its per-agent actor, never applied directly and never self-approved (S3, S4). Connecting Claude Desktop and other MCP clients is covered in [HTTP MCP Server](../mcp/http-mcp-server).

## 5. Authenticate callers as actors

Headless callers are actors, and the kind of actor decides what succeeds:

- **Anonymous** callers can run the public operations only (`published()`, `getPublicDocument`, `resolveRedirect`).
- **API keys** (created in the admin Settings page, or with the `createApiKey` operation) authenticate as `Bearer tscms_…`. Keep keys on a server; never ship one in a browser bundle.
- **Named agent actors** get scoped keys (`agent.use` plus the content permissions they need, without `review.decide` or `settings.manage`), so every agent write is attributable and revocable.
- **Site users are not callers.** Members and customers of a site built on the CMS authenticate against the site, and receive no CMS permissions at all — see the [actor matrix](../architecture/actors).

## 6. Prove the parity before you rely on it

The headless starter ships the S5 contract suite:

```bash
pnpm --filter starter-headless-api test:starter
```

The property to hold in your own app is the same one the suite checks: one contract test set — including the negative cases (a validation failure, a permission denial, a staged write) — passes unchanged against REST, the typed client, and MCP. If a capability ever exists on only one transport, that is a bug in the registry, not a feature of the transport.

## Next steps

- [The Eight Seams — S3, S4, S5](../architecture/seams)
- [`@tanstack/cms-client` reference](../api/cms-client)
- [Routes & HTTP Endpoints](../api/routes-and-endpoints)
- [Shared Operation Registry](../mcp/operations-registry)
- [Choosing a Starter — when headless is a mode overlay on a class, not the deliverable](../getting-started/choosing-a-starter)
