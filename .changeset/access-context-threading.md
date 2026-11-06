---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-client': minor
'@tanstack/search-cms': minor
---

Read through an explicit access context. An access context says who reads (the actor and permissions) and in which mode (`live`, `preview` or `edit`).

- `@tanstack/cms-core/server` exports:
  - the `AccessContext` type and its builders: `publicContext()`, `accessContext({ session, mode, agent })`, `systemContext(reason)` (the reason is required), `previewContext`, `previewTokenContext` and `withMode`;
  - the checks `canReadCollection`, `canReadDocument`, `assertReadable` and `redactFor`;
  - the bound handle `cmsAs(cms, ctx)`, which accepts a `createCms` instance or the `defineCms` result;
  - the `…As(ctx, …)` form of every read verb.
- `postRead` hooks receive `access`.
- Event handlers receive `access`, a system context naming the handler, and the outbox `cms` client reads as it (`cms.access`).
- `runOp(name, input, actor, access)` and `cmsTools(actor, { access })` run as an explicit context. A tool call's runtime context under `CMS_ACCESS_KEY` takes precedence.
- `@tanstack/cms-api`:
  - builds one context per request with `requestAccessContext(request)`, and the `x-cms-read-mode` header narrows it;
  - hands it to operations as `CmsOpContext.access`;
  - runs WebMCP and `/api/mcp` as an agent context per request.
  - `@tanstack/cms-api/start` builds the context from `getRequest()` and exports `getCmsAccessContext()` for app server functions.
- `@tanstack/cms-client`: `createCmsClient({ mode })` sends the read mode on every call and keys its cache by it.
- `@tanstack/search-cms`: `createCmsSearch({ access })` searches as the context (default `publicContext()`).

The old forms keep working: the `session`, `publishedOnly` and `publicRead` read options, `runWithSession`, and `createCmsSearch({ session, publishedOnly, publicRead })`. They are deprecated for reads.

Breaking: `CmsOpContext` has a required `access` field. Code that builds a `CmsOpContext` by hand, for example to call an op's `run` in a test, must add `access: accessContext({ session, mode: 'edit' })`. The interface functions (`executeInterface`, `submitInterface`, …) still take `{ session, actor }`.

Behaviour change: `getPublicDocument` now skips a draft the caller can't read and returns the next match. Previously that draft shadowed the match and the call returned `null`.
