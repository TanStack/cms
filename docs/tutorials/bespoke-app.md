---
title: Build a Bespoke Domain App
id: bespoke-app
order: 5
description: "Build a custom domain app on the CMS database — card and timeline views from the Headless UI Tools, the canned admin restricted to Review only, staged agent writes, and a read-only /ask operation — following the Contact Cards starter (class #10)."
keywords:
  - tanstack cms
  - tutorial
  - bespoke app
  - headless ui tools
  - cms-ui-react tools
  - FieldInput
  - Diff
  - contact cards
  - seam s1
---

You want an app whose interface *is* the product — cards, timelines, boards, domain-specific forms — with the CMS supplying the database, validation, auth, and review workflow underneath. You do **not** want to fork the canned admin, and you do not want to rebuild field editors the admin already has.

This tutorial builds the pattern of [`starters/contact-cards`](https://github.com/TanStack/cms/blob/main/starters/contact-cards): a people-and-relationships app with a bespoke card view and timeline, a form generated from the collection definition, Review as the *only* canned-admin surface, an agent whose writes are staged, and a read-only ask operation with citations. It exercises seams [S1](../architecture/seams#s1-canned-admin--headless-ui-tools--the-dogfood-seam--critical) (admin built on the tools), S3 (governed writes), S5 (one contract), and S6 (bespoke rendering).

To run the finished starter instead of building along:

```bash
pnpm install
pnpm --filter starter-contact-cards dev   # http://localhost:3110
```

## 1. Start from a working CMS app

Follow the [Quick Start](../getting-started/quick-start) (or clone the `contact-cards` starter) so you have `src/cms.config.ts`, the `tanstackCms()` Vite plugin, and `cmsVirtualRoutes()` mounted. Everything below changes the config and adds your own routes and views — the install does not change.

## 2. Model the domain as ordinary collections

A bespoke app's data is not special. `person` and `relationship` are plain collections; the relation between them is a `relation` field:

```ts
import { defineCollection } from '@tanstack/cms-core'

const person = defineCollection({
  name: 'person',
  label: 'People',
  titleField: 'name',
  fields: [
    { name: 'name', label: 'Full Name', type: 'text', required: true },
    { name: 'whatTheyDo', label: 'What They Do', type: 'text', required: true },
    {
      name: 'specialty',
      label: 'Specialty Facet',
      type: 'select',
      options: ['compilers', 'systems', 'design', 'product'],
      defaultValue: 'systems',
    },
    { name: 'organization', label: 'Organization', type: 'text' },
  ],
})

const relationship = defineCollection({
  name: 'relationship',
  label: 'Relationships & Interactions',
  titleField: 'summary',
  fields: [
    { name: 'summary', label: 'Summary', type: 'text', required: true },
    { name: 'person', label: 'Person', type: 'relation', collection: 'person' },
    { name: 'occurredAt', label: 'Occurred At', type: 'date' },
  ],
})
```

Register both in `defineCms({ collections: { person, relationship } })`, with a `seed` so the app boots with data. Because the schema is defined once (S2), these definitions also generate the admin forms, the API and MCP shapes, and the search index — your bespoke views consume them, they don't restate them.

## 3. Restrict the canned admin to Review only

The app keeps exactly one canned surface — the review queue, where staged changes are approved — and drops the rest. `cmsVirtualRoutes()` takes an `include` for route groups and a `routes` map to drop individual admin routes:

```ts
import type { CmsVirtualRoutesOptions } from '@tanstack/cms-ui-react/virtual-routes'

export const REVIEW_ONLY_ROUTES_CONFIG = {
  include: { public: false, admin: true, api: true },
  routes: { content: false, edit: false, agent: false, settings: false },
} satisfies CmsVirtualRoutesOptions

// vite.config.ts
// tanstackStart({ router: { virtualRouteConfig: cmsVirtualRoutes(REVIEW_ONLY_ROUTES_CONFIG) } })
```

With `content`, `edit`, `agent`, and `settings` dropped, `/review` is the only admin page left mounted. Your own routes are added with `children` as in [Building Pages](../schema/building-pages#adding-custom-routes).

## 4. Load data with the CMS server functions

Bespoke routes read through the same operations as every other surface. In a route loader, the server functions from `@tanstack/cms-api/start` give you published documents in-process:

```ts
import { listPublishedDocuments } from '@tanstack/cms-api/start'

const [people, relationships] = await Promise.all([
  listPublishedDocuments({ data: { collection: 'person', limit: 50 } }),
  listPublishedDocuments({ data: { collection: 'relationship', limit: 50 } }),
])
// people.items: Array<{ id, doc }> — map them into your view's row shape here
```

Map documents into the small row types your views actually need (`{ id, name, whatTheyDo, specialty }`) at the loader boundary. Views should not know what a raw CMS document looks like.

## 5. Build the views from the tools — and only the tools

This is the step the seam lives or dies on. Import UI primitives from `@tanstack/cms-ui-react/tools` — the same entry point the canned admin is built from:

```tsx
import { AdminShell, CommentsPanel, Diff, FieldInput } from '@tanstack/cms-ui-react/tools'
import type { Collection, Doc } from '@tanstack/cms-core'
```

**Generate the form from the collection definition.** Do not hand-write an input per field. Map `collection.fields` to `FieldInput` and every field type — text, select, relation, date, and the rest — renders with the same editor, validation display, and access behaviour as in the canned admin:

```tsx
export function PersonForm({ personCollection, draftPerson, onDraftChange }: {
  personCollection: Collection
  draftPerson: Doc
  onDraftChange: (field: string, value: unknown) => void
}) {
  return (
    <div>
      {personCollection.fields.map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          value={draftPerson[field.name] ?? ''}
          changed={false}
          onChange={(val) => onDraftChange(field.name, val)}
        />
      ))}
    </div>
  )
}
```

**Lay out the domain views yourself.** Cards, timelines, graphs — these are your app's components, rendering the row types from step 4. They import nothing from the themed public rendering (`SiteShell`, `BlocksView`): themed pages, bespoke shells, and generated views share the data layer, not a component model (S6).

**Build the review screen from the review primitives.** `Diff` renders the field-by-field comparison with approve/reject; `CommentsPanel` carries the discussion; `AdminShell` frames it like the built-in admin pages:

```tsx
export function ReviewScreen({ personCollection, docId, current, proposed, onApprove, onReject }: {
  personCollection: Collection
  docId: string
  current: Doc
  proposed: Doc
  onApprove: () => void
  onReject: () => void
}) {
  return (
    <AdminShell>
      <Diff collection={personCollection} current={current} proposed={proposed} onApprove={onApprove} onReject={onReject} />
      <CommentsPanel collection={personCollection.name} id={docId} />
    </AdminShell>
  )
}
```

The full tools surface — `FieldInput`, `RelationPicker`, `CollectionSection`, `Diff`, `CommentsPanel`, `AssigneePanel`, `CommandPalette`, `MarkdownEditor`, and more — is listed in the [`@tanstack/cms-ui-react` reference](../api/cms-ui-react#headless-ui-tools-tanstackcms-ui-reacttools). If your screen needs a primitive that isn't there, that primitive belongs in the tools package; adding it as a private component in your app — or worse, inside the admin — is how S1 breaks.

## 6. Give agents a named actor with no publish right

Agents working in this app act as themselves, not as the owner. A custom role grants read, write, and agent use — and deliberately not publish:

```ts
// in defineCms({ ... })
roles: {
  'agent-actor': ['content.read', 'content.write', 'agent.use'],
},
```

Map your agent's credential to that role in your `auth.getUser` (the starter maps an `x-actor: agent:*` header; a real app maps its API key or session). Every write from that actor is staged into `/review`, attributed to the named agent, and invisible to readers until a human approves it (S3, S4). The starter's seam test asserts exactly this: a staged `create_document` from `agent:card-assistant` reads back as not-yet-existing until `approve()`.

## 7. Add a read-only ask operation

A bespoke app often wants answers *over* its data, with receipts. A custom operation with `defineOp()` is read-only by construction when it only queries — and "not in the data" is a first-class answer, returned with empty citations:

```ts
import { defineOp } from '@tanstack/cms-core'
import { queryDocumentSummaries } from '@tanstack/cms-core/server'
import { z } from 'zod'

const askContacts = defineOp({
  name: 'askContacts',
  method: 'GET',
  access: 'content.read',
  input: z.object({ question: z.string().min(1), specialty: z.string().optional() }),
  run: async (input) => {
    const summary = await queryDocumentSummaries({
      collection: 'person',
      search: input.question,
      columns: ['name', 'whatTheyDo', 'specialty', 'organization'],
    })
    const items = input.specialty ? summary.items.filter((i) => i.values?.specialty === input.specialty) : summary.items
    if (items.length === 0) return { answer: 'Not in the data.', citations: [] as Array<string> }
    return {
      answer: items.map((i) => `${String(i.values?.name ?? i.title)}: ${String(i.values?.whatTheyDo ?? '')}`).join('; '),
      citations: items.map((i) => `person:${i.id}`),
    }
  },
})
// defineCms({ ops: [askContacts], /* ... */ })
```

Because the op is registered in the operations registry, it is callable over the server functions, the HTTP API, and MCP with the same access check — the app doesn't maintain a separate ask endpoint (S5). This example answers deterministically from search, with no model at all; swapping the body for a `chat()` call with the same input/output shape keeps the contract.

## 8. Check the seam held

The starter ships its acceptance test; the same checks apply to your app:

```bash
pnpm --filter starter-contact-cards test:starter
```

- Views import only from `@tanstack/cms-ui-react/tools` — no public theme components, no private internals.
- A write from the agent actor is staged and unreadable until approved; the same write from the client and from MCP behaves identically.
- The only canned-admin route mounted is `/review`.
- Adding a field to `person` changes the bespoke form, the admin form, and the ask results with no view code changes.

## Next steps

- [The Eight Seams — S1, S3, S5, S6](../architecture/seams)
- [`@tanstack/cms-ui-react` — Headless UI Tools reference](../api/cms-ui-react#headless-ui-tools-tanstackcms-ui-reacttools)
- [Review Queue & Governance](../agents/review-queue)
- [PRM — the banner app for this class](../starters/prm)
