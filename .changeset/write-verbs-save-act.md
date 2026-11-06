---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-client': minor
---

`save` and `act` are the canonical writes, rooted in the operations registry beside `get` and `list` (`writeVerbs`, `saveInput`, `actInput` in `@tanstack/cms-core`). Every write is an action of the collection's document state strategy, and both return `{ id, collection, doc, state: { label, published, revision, changeSet }, availableActions }`.

- Server: `cmsAs(cms, ctx).save({ collection, id, doc, create?, publish?, expectedRevision?, expectedPendingVersion?, instruction? })` and `.act({ collection, id, action, publishAt?, reason?, expectedVersion? })`, and the argument forms `saveAs(ctx, options)` and `actAs(ctx, options)`. `save` merges `doc`, a patch, onto the caller's own open change set or the live document. The caller picks the action: an agent `submit`s for review, a publisher `edit`s (a draft of a published document unless `publish` is set), and anyone else `submit`s. `act` runs an action the strategy offers the caller (`approve`, `reject`, `discard`, `schedule`, or a custom step). `documentWriteState(collection, id)` reads the `state` on its own.
- HTTP and Start: the `save` (`content.write`) and `act` operations, and Start server functions.
- Client: `client.save(options)` and `client.act(options)`, typed from `Register`.
- Agents: `save_document`, named `<verb>_<noun>` from the registry. An agent's save is always staged for review. `act` is not an agent tool.
- Reads that feed a write: `get` takes `staged: false` (in `getInput`, so on every surface) to read the committed document without its staged changes, published or not. It is the canonical form of `readDocumentAs` in an `edit` or system context.

**Breaking:** `save`, `act` and `save_document` are reserved operation names, so an app op with one of these names fails as a duplicate.

`saveDoc`, `createDoc` and `actOnChange` (operations), and `create_document` and `update_document` (agent tools), are deprecated in favour of `save` and `act`. They now run on the same path and keep their bags and results.
