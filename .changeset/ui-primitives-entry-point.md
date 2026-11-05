---
'@tanstack/cms-ui-react': minor
---

Breaking: rename the `@tanstack/cms-ui-react/tools` entry point to `@tanstack/cms-ui-react/primitives`, with no alias. Migrate by changing the import path: `from '@tanstack/cms-ui-react/tools'` → `from '@tanstack/cms-ui-react/primitives'`.

Breaking: pickers take their search backend as a prop instead of a React context. `RelationSearchContext` and `PaletteSearchContext` are removed. Pass `relationSearch` to `FieldInput` (it reaches relation fields nested in groups, arrays and blocks) or `search` to `RelationPicker`, and `search` to `CommandPalette` or `paletteSearch` to `AdminShell`. Each defaults to the built-in `listDocumentSummaries` search.

Breaking: a primitive's `collection` parameter is always the collection's name, as in the read and op APIs. `columnFields`, `defaultSort`, `CollectionSection` and `Diff` now take the name instead of the `Collection` object (`columnFields(collection)` → `columnFields(collection.name)`), and `LocaleControls`' `collectionName` prop is renamed `collection`. `FieldInputComponentProps` is now exported.
