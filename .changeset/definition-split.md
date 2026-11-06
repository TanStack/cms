---
'@tanstack/cms-core': minor
'@tanstack/cms-cli': minor
'@tanstack/cms-skills': minor
'@tanstack/cms-connect-atproto': minor
---

Split plugins into a definition and a runtime, and attach a collection's
server-bound hooks, access, and storage in the runtime config.

**Breaking: `definePlugin({ definition, runtime })`.** A plugin's `name`,
`collections`, `adminNav`, `routes`, and `adminRoutes` go in
`definition: definePluginDefinition({ … })`; its `blockTypes`, `fieldTypes`,
`ops`, `eventHandlers`, and `onEvent` go in `runtime`. The flat
`definePlugin({ name, … })` form throws, and so does a key on the wrong side.
`@tanstack/cms-core/definition` exports `definePluginDefinition` (and the
`CmsPluginDefinition` type) in place of `definePlugin`, which is now
root-only. To migrate, run this from a TanStack CMS checkout:

```bash
pnpm codemod definition-split <path-to-your-app>
```

```ts
// before
definePlugin({ name: 'analytics', collections: [pageview], ops: [topPages] })
// after
definePlugin({
  definition: definePluginDefinition({
    name: 'analytics',
    collections: [pageview],
  }),
  runtime: { ops: [topPages] },
})
```

List the plugin's definition in `defineCmsDefinition({ plugins })` and the
plugin in the runtime config's `plugins`; the runtime entry replaces the
definition entry of the same name. A plugin with no collections or routes,
like the AT Protocol connector, can sit in the runtime config alone. One-file
apps list the plugin once in `defineCms({ plugins })`, as before.

**Breaking: the runtime config's `collections` is an object keyed by
collection name.** `defineCms(definition, { collections: { post: { hooks,
access, storage } } })` attaches the server-bound half of a collection the
definition declares. Hooks are typed from the collection's fields. An unknown
name, any other key, or a hook or rule the definition already sets throws.
Before, the runtime config couldn't name `collections` at all.

- The same codemod writes `cms.definition.ts` next to each `cms.config.ts`
  (collections, `admin`, plugin definitions, and what they depend on) and
  rewrites the config to `defineCms(definition, runtime)` with
  `Register { cms: typeof definition }`. Hooks and access that import server
  code have to be moved to the runtime `collections` by hand.
- `defineInterfaceCollection` is exported from `@tanstack/cms-core/definition`.
- `@tanstack/cms-cli`: `tanstack-cms init` writes `src/cms.definition.ts` and a
  `src/cms.config.ts` that calls `defineCms(definition, { … })`. If either file
  exists, both are kept unless `--force` is passed.
- `@tanstack/cms-skills`: code-mode `applySkillToCode` adds a skill's
  collections to `cms.definition.ts`, creating it and a `cms.config.ts` in a
  new app. A one-file app still gets them appended to `cms.config.ts`.
- `@tanstack/cms-connect-atproto`: `createAtprotoConnector()` returns a
  runtime-only plugin; add it to the runtime config's `plugins`.
