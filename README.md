# TanStack CMS — POC

A proof-of-concept of the [TanStack CMS concept](./CONCEPT.md): an **agent-native
CMS** built on TanStack Start. Three kinds of user — developers, editors, and AI
agents — operate on the same schema-driven content, and every agent write flows
through one human-approval review queue.

Built with `@tanstack/ai` (Anthropic for text, Google Gemini "Nano Banana" for
images), `@tanstack/ai-mcp` (MCP server), and `@mcp-b/transports` (in-page WebMCP).

## What works

**Schema-as-code.** Collections are defined once in `src/collections.ts` as
TypeScript field descriptors. The Zod schema, the admin forms, the agent's
structured output, and the agent/MCP tool schemas are all derived from that one
definition. Add a field once; it appears everywhere.

**Block-based content + a renderer.** A page's body is a `blocks` field — an
ordered list of typed blocks (hero, rich text, image, CTA). A block type is just
a named field-group, so the same schema-as-code machinery renders the admin
*block editor* (add/reorder/edit, with per-block AI images) and the *public
renderer* at `/p/:id` (one component per block type). This is the actual CMS
content model, not a flat text blob.

**On-page agent (the #1 banner demo).** On a rendered page, type a sentence —
the page changes live, changed blocks ring in indigo, you approve to publish.
Driven by structured output over the blocks. (Anthropic's structured output
rejects `oneOf`, so the model fills a union-free flat block schema that's
normalized back into typed blocks server-side — the concept's "blocks are the
hard part," handled.)

**Two AI authoring surfaces.**
- *Inline editor agent* (`/edit/:collection/:id`) — a human editing one document:
  type an instruction, see a field-by-field diff, approve, save. Immediate.
- *Content agent* (`/agent`) — a conversational, tool-calling agent that can
  **create and edit across collections**. It reads existing content, writes real
  copy, and stages every change for review.

**Governance / review queue (`/review`).** Every write proposed by *any* agent —
the content agent, an external MCP client, or an in-page WebMCP (browser) agent —
lands in one queue, attributed to its source, with a diff and approve/reject.
Nothing publishes until a human approves. Approvals/rejections are recorded in an
audit trail. This is the concept's "governance is the buying bottleneck" thesis.

**Agents as first-class citizens (MCP + WebMCP).** The CMS operations
(`list_collections`, `list_documents`, `read_document`, `create_document`,
`update_document`) are defined once (`src/cms-schemas.ts`) and exposed three ways:
- the in-app content agent (as `@tanstack/ai` tools),
- an **HTTP MCP server** at `/api/mcp` (for Claude Desktop / external agents),
- an **in-page WebMCP** server (MCP-B over postMessage) so a browser agent like
  Claude in Chrome can drive the CMS — see the live "WebMCP · N tools" badge.

**AI images (Nano Banana via TanStack AI).** Image fields support upload, AI
text-to-image generation, and **in-place image editing** (image-to-image: "change
the lighting to purple neon" edits the existing image, keeping composition). AI
image results are proposed and approved before they're applied.

## Architecture (where to look)

```
src/
  collections.ts        schema-as-code: fields + block types → Zod/forms/renderer/tools
  cms-schemas.ts        the CMS operation registry (client-safe, shared)
  components/
    blocks-view.tsx     the public renderer: one component per block type
  server/
    store.ts            JSON store: documents + pending queue + audit trail
    cms-ops.ts          runOp(name, input, actor) — one path all agents use
    cms-tools.ts        ops wrapped as @tanstack/ai tools (for chat + MCP)
    api.ts              server fns: inline editor, review queue, content agent
    mcp.ts              HTTP MCP server (createMCPServer)
    images.ts           upload + Gemini generate/edit server fns
    media.ts            image storage + serving
  routes/
    index.tsx           content list (with hero thumbnails)
    edit.$collection.$id.tsx   inline editor + block editor + image field
    p.$id.tsx           public rendered page + on-page editing agent
    agent.tsx           conversational content agent
    review.tsx          review queue + audit trail
    api.cms.ts          JSON-RPC over the ops (used by WebMCP handlers)
    api.mcp.ts          mounts the HTTP MCP server
    api.media.$name.ts  serves uploaded/generated images
  lib/
    webmcp.tsx          registers the CMS tools in-page over WebMCP
    media-img.tsx       robust image rendering (blob-fetch)
```

## Run

```bash
# .env.local (git-ignored) — the agents need real keys:
#   ANTHROPIC_API_KEY=...   (text agents)
#   GEMINI_API_KEY=...      (image generation/editing)
pnpm install
pnpm dev                    # http://localhost:3003
```

Content persists to `.data/cms.json`; images to `.data/uploads/` (both
git-ignored, seeded on first run).

## Deliberately out of scope (this POC)

SQLite/libsql (uses a JSON file — swap `server/store.ts`), the Payload migration
skill, i18n, revisions/scheduling, auth on the MCP endpoint, per-collection MCP
servers, metered billing. The `navigator.modelContext` native WebMCP API is
Chrome-flag-only in 2026, so this uses the installable MCP-B transport instead.
