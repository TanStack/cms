---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-client': minor
---

`get` and `list` are the canonical reads, with one bag each at every layer, rooted in the operations registry (`readVerbs`, `getInput`, `listInput` in `@tanstack/cms-core`).

- Server: `cmsAs(cms, ctx).get({ collection, id | locator, locale?, populate? })` and `.list({ collection?, locale?, where?, sort?, limit?, offset?, cursor?, populate? })`, and the argument forms `getAs(ctx, options)` and `listAs(ctx, options)`. A `live` context reads published documents; `preview` and `edit` read the working copy, with staged changes overlaid. `get` resolves to `{ id, collection, doc }` or `null`, and `list` to `{ items, total, nextCursor? }`. `list` pages 100 at a time by default (at most 500). `populate` defaults to `false`.
- HTTP and Start: the public `get` and `list` operations (and Start server functions), reading as the public site does: published documents for anyone, and the working copy for callers who may read drafts unless they ask for `live`.
- Client: `client.get(options)` and `client.list(options)`, typed from `Register`.
- Agents: `get_document` (new), and `list_documents`, both named `<verb>_<noun>` from the registry (`agentToolName`). `search_documents` stays its own verb.

**Breaking:**

- `list_documents` takes the `list` bag and returns `{ items: [{ id, collection, doc }], total, nextCursor? }` instead of an array of summaries. `limit` defaults to 100, and staged creates are no longer listed (`get_document` reads them).
- `get` and `list` are reserved operation names, so an app op named either one fails as a duplicate.

`read_document` is deprecated in favour of `get_document`. The older read verbs and operations keep their behaviour.
