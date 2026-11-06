---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-cli': minor
'@tanstack/search-cms': minor
---

**Breaking:** reads fail closed. A read without an access context is a public read, and nothing reads with an ambient session.

- The plain read functions in `@tanstack/cms-core/server` are deprecated and read as `publicContext()`: published documents only, redacted for an anonymous visitor. They used to read everything, drafts included. The affected functions are `queryDocuments`, `groupDocuments`, `queryDocumentSummaries`, `listDocuments`, `readDocument`, `readDocumentWithPending`, `readSingleton`, `readDocumentBySlug`, `findDocumentBySlug`, `populateRelations`, `findReferences`, `listTranslations` and `listRevisions`. They are removed in a later alpha. Read with `cmsAs(cms, ctx)` or the `…As(ctx, …)` form instead.
- Their `session`, `publishedOnly` and `publicRead` options are removed, along with the `ContextQueryOptions` type. `createCmsSearch` no longer takes `session`, `publishedOnly` or `publicRead`; pass `access`.
- `runWithSession` and `currentSession` are removed. Pass the session, or an access context, to the call that needs it:
  - `runOp(name, input, actor, access)` and `cmsMcp.fetch(request, access)` require a context, and throw `UNAUTHORIZED` without one.
  - A `cmsTools` call with neither a per-call context (`CMS_ACCESS_KEY`) nor `options.access` fails with `UNAUTHORIZED`.
  - `afterChange` and `afterDelete` hooks receive the writer's `session` (new `DeleteHookArgs` type).
  - `createApiKey(input, { session })`, `revokeApiKey(id, { session })` and `recordAdminAudit({ …, session })` take the acting session for the audit log.
  - `resolveSession()` without a request resolves as a request with no credentials.
- The `search_documents` agent tool takes `mode` (`live`, `preview` or `edit`) instead of `publishedOnly`. A mode wider than the caller's own is ignored. The new `narrowMode(ctx, mode)` does the same for app code.
- `tanstack-cms atproto publish` publishes the published version of a document.

Leaks fixed:

- `readDocumentBySlug` and `findDocumentBySlug` check access on the matched document.
- Populated relations follow the reading context, including `publicRead`, so a `publicRead` reader sees published targets the way it sees published sources. A relation into a collection the reader can't read is left out.
- A preview token's document is redacted as for an anonymous visitor.

Migration: run `pnpm codemod access-context`. It rewrites calls to the `…As` form:

- a call that passed a `session` becomes `accessContext({ session, mode })`;
- `publishedOnly: true` becomes `publicContext()`;
- an unscoped read becomes `systemContext('access-context codemod: was an unscoped read')`, with a warning.

Replace each such reason with a real one, or with the visitor's context where the read serves the public. Replace `runWithSession(session, fn)` by hand with an explicit `session` option or context. See "Reads take an access context" in the upgrade guide.
