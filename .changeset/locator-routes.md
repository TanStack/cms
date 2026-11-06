---
'@tanstack/cms-core': minor
'@tanstack/cms-ui-react': minor
---

Collections served at their locators. A collection's `publicPrefix` (`'/docs'`, or `'/'` for the site root) serves each document at `{publicPrefix}/{locator}`: `createRoutes()` mounts a catch-all `{publicPrefix}/$` per such collection (the new `collections` spec key drops, limits or replaces them), and the prefix gives the collection a default `path`, so the sitemap, "View" links and page navigation use the same URL. `definition.collections()` carries `publicPrefix`. New exports: `documentPath`, `publicPrefixOf` and `normalizePublicPrefix` from `@tanstack/cms-core`, and `normalizePublicPrefix`, `SHADOWED_LOCATORS_KEY` and the `ShadowedLocators` type from `@tanstack/cms-core/definition`. `tanstackCms()` passes the route segments that shadow each collection's locators to the build as a `define`.

**Breaking:**

- When a commit, approval or scheduled publish changes the URL of a published document (from `path` or `publicPrefix`), the engine adds a permanent redirect from the old URL to the new one in the redirects collection, in the same transaction, and retargets redirects that pointed at the old URL. This applies to existing `path` functions built from the slug too, and only when the CMS has a redirects collection.
- Writes to a `publicPrefix` collection fail with `VALIDATION_FAILED` when the locator's first segment is another route under the prefix (`api` or the admin base path at the site root, an app or plugin route, another collection's prefix). A generated slug steps past it.
- A collection with `publicPrefix: '/'` mounts its catch-all at `/$` in place of `notFound`. `createRoutes()` throws when `notFound` is replaced by your own file, when a catch-all path is another route's, or when a prefix starts inside the admin or API routes. `defineCmsDefinition()` and `defineCms()` throw when two collections share a prefix.
- When the `page` collection has a `publicPrefix`, the home page, site nav and docs sidebar link to its locator URLs instead of `/p/<id>`.
