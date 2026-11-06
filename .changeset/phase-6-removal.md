---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-client': minor
'@tanstack/cms-ui-react': minor
'@tanstack/search-cms': patch
---

This alpha finishes the core API refactor: one read vocabulary (`get`, `list`, and `searchAs` for full-text search), one write vocabulary (`save`, `act`), access contexts on every read, and the `document.*` event names. The verbs and aliases the earlier steps deprecated are removed. See step 31 of the [upgrading guide](https://github.com/TanStack/cms/blob/main/docs/deployment/upgrading.md#31-the-deprecated-verbs-are-removed), which lists every removed name, its replacement and its codemod. From a TanStack/cms checkout, run them in this order and review each warning:

```sh
pnpm codemod access-context /path/to/your/app
pnpm codemod read-verbs /path/to/your/app
pnpm codemod write-verbs /path/to/your/app
pnpm codemod event-names /path/to/your/app
```

**Kept for one more alpha, removed in the next alpha:** `queryDocumentsAs` and `queryDocuments` (use `searchAs` or `listAs`), `readDocumentAs` and `readDocument` (use `getAs`, with `staged: false` for a read that feeds a write), their `cmsAs(cms, ctx)` methods, the `getPublicDocument` operation and Start function (use `get`), and the `read_document` agent tool (use `get_document`).

**Breaking, removed:**

- `@tanstack/cms-core/server`: the read functions without a context (`readSingleton`, `populateRelations`, `listDocuments`, `queryDocumentSummaries`, `groupDocuments`, `findReferences`, `listTranslations`, `listRevisions`, `readDocumentWithPending`, `readDocumentBySlug`, `findDocumentBySlug`; use the `…As(ctx, …)` form), `readDocumentBySlugAs` (use `getAs` by `id`, then by `locator`), and `findDocumentBySlugAs` (use `getAs` per collection), with the matching `cmsAs(cms, ctx)` methods. `searchAs(ctx, options)` is new: full-text and multi-collection search, `queryDocumentsAs` under its canonical name.
- Operations and `@tanstack/cms-api/start` functions: `listPublishedDocuments` (use `list`), `saveDoc` (use `save`), `createDoc` (use `save` with `create: true`) and `actOnChange` (use `act`, with the document's id instead of the pending change's).
- Agent tools: `create_document` (use `save_document` with `create: true`) and `update_document` (use `save_document`).
- `@tanstack/cms-client`: `collection(name).published`, `.save` and `.create` (use `client.list` and `client.save`).
- Events: the short names `publish`, `unpublish`, `delete`, `change` and `update`, and the `CmsEventAlias` type. A webhook `events` list that uses a short name now throws at `defineCms`, and an `onCmsEvent` filter throws when it subscribes, naming the replacement.

**Behaviour changes to check, because nothing fails when they bite:**

- **Relations are populated by default.** `get`, `list`, `client.get/list`, the `get`/`list` operations and `get_document` return `relations` beside each document unless called with `populate: false`. Code that only needs ids pays for the extra reads.
- **Content roles are no longer guessed from field names.** Collections that don't declare `summaryField`, `bylineField`, `dateField` and the rest lose SEO descriptions, social images, JSON-LD dates and authors, and post-card summaries, with no error. `pnpm codemod explicit-roles` declares what the old fallbacks picked.
- **A `publicPrefix` gives a collection a default `path`** derived from each document's locator, so the sitemap, "View" links and page navigation move to `{publicPrefix}/{locator}`, and a published URL change adds a redirect when the CMS has a redirects collection.
- The `save` operation records the operation's actor in revisions and the review queue (for example `api` over HTTP), where `saveDoc` recorded `human`. A staged create no longer records the "Created document" instruction.
- `save` with `create: true` (and `save_document` with `create: true`) refuses an existing id with `CONFLICT`. `create_document` replaced the document.
- `list` with a `locale` filters by document locale; `listPublishedDocuments` resolved localized fields instead.
- The canned `/p/$id` and `/post/$id` routes and `cmsDocumentQueryOptions` read only their own collection, by id and then by locator. They used to resolve the key across collections.
- The agent chat's Approve button reads the staged change from `save_document`'s `state.changeSet`.
