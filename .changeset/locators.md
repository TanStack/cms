---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-client': minor
'@tanstack/cms-store-postgres': minor
---

Locators and nested slugs. Every document has a locator, its lookup key within the collection, derived by the collection's `locatorStrategy`. The default, `slugOrId`, uses the normalized slug, or the id when there is none. Locators are unique per collection and locale and are stored in their own index. `get({ collection, locator })` resolves through it, and `get`/`list` results carry `locator` next to `id`. A slug generated from the title (the field was empty) gets `-2`, `-3`, … on its last segment when its locator is taken; a given slug fails instead. Slug fields take `nested: true` for `/`-separated slugs (`guides/intro`), each segment validated and slugified on its own, and `/` alone is the collection root (locator `''`). New exports: `slugOrId`, `locatorStrategyOf`, `normalizeLocator`, and the `LocatorStrategy` and `LocatorInput` types. Storage adapters may implement the optional `findDocumentsByLocator` and store `DocumentIndex.locators`; adapters without them fall back to slug and id lookups.

**Breaking:**

- SQLite schema v17 and Postgres schema v9 add an empty `locators` table, unique on collection, locale and locator. The engine fills it from the stored documents on first start (and rebuilds it when the config changes how locators are derived). Documents that already share a locator are logged as a warning: the first id keeps it, and saving another fails until its slug changes. Collections whose slugs are only unique within a scope need a `locatorStrategy` that includes the scope.
- Writes (commit, stage, approve, restore) fail with `VALIDATION_FAILED` when the slug is another document's locator in the same collection and locale, or when a single-segment slug is another document's id.
- `get({ locator })` no longer finds a slugged document by its id. Use `get({ id })`.
- A `localized` slug field keeps its per-locale value on save instead of being regenerated from the title.
