---
'@tanstack/cms-core': minor
'@tanstack/cms-ui-react': minor
---

**Breaking:** field inputs and list cells move out of the config, into the
renderers module that block renderers use. `Field.input` is now a string: the
name of an input in `defineRenderers({ inputs })`. `FieldTypeDefinition` drops
`input` and `cell`; a custom field type's components go under
`defineRenderers({ fieldTypes: { <type>: { input, cell } } })`.
`defineCollection`, `defineBlock`, `defineFieldType`, `defineCms`, and plugins
throw on a field `input` component or a field type `input` / `cell`, naming
the replacement.

The admin routes use the module named in
`createRoutes(definition, { renderers })`. Bespoke admins pass the object as a
prop: `FieldInput` (threaded to nested group, array, and block fields) and
`CollectionSection` take `renderers`, and `columnFields(collection, session,
renderers)` takes it as a third argument. `defineRenderers` and the
`CmsRenderers` / `FieldTypeRenderers` types are exported from
`@tanstack/cms-ui-react`, `/site`, and `/primitives`. A field naming an input
that isn't bound logs a warning and uses its type's input.

```tsx
// src/cms.renderers.tsx
export const renderers = defineRenderers({
  fieldTypes: { rating: { input: RatingInput, cell: RatingCell } },
  inputs: { sku: SkuInput }, // { name: 'sku', type: 'text', input: 'sku' }
})
```
