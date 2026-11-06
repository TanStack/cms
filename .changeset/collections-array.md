---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-cli': minor
'@tanstack/cms-skills': minor
'@tanstack/cms-migrate-wp': minor
---

**Breaking:** `defineCms({ collections })` (and `createCms`, `runWithCmsConfig`,
and `definePlugin({ collections })`) now takes an array of collections instead
of an object keyed by name:

```ts
// before
defineCms({ collections: { post, author } })
// after
defineCms({ collections: [post, author] })
```

Each collection's `name` is its only identifier, so the key/`name` mismatch the
object form allowed is gone. A repeated name, in the app's own collections or a
plugin's, throws at `defineCms`. Passing the old object form throws a
`TypeError` that points at the array form.

The resolved config (what `defineCms` and `getCmsConfig()` return, now typed
`ResolvedCmsConfig`) still exposes `collections` keyed by name, so
`cms.collections.post` and `RegisteredDoc<'post'>` keep working. To build a new
config from a resolved one, pass the collections back as an array:
`defineCms({ ...cms, collections: Object.values(cms.collections) })`.

Migrate with the codemod from a TanStack/cms checkout. It rewrites configs,
plugins, and `Record<string, Collection>` collection variables, and warns where
a key differed from its collection's `name` or a variable was indexed by name:

```sh
pnpm codemod collections-array --dry /path/to/your/app
pnpm codemod collections-array /path/to/your/app
```

`tanstack-cms init`, the skills scaffold, and the WordPress schema inference now
emit the array form.
