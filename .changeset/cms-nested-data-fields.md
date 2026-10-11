---
'@tanstack/cms-core': minor
---

Add serializable `DataField` descriptors and validators for nested objects (`group`) and arrays of objects (`array`). Export `compareFieldDefinitions` and `applyFieldAdditions` for safe recursive schema evolution, preserving existing values and array order while filling added defaults. Validate descriptor defaults, sibling names, nesting depth, and field counts.

Honor and validate explicit array/object defaults when generating document schemas, including nested defaults. TanStack Base consumes these CMS capabilities in its dynamic collection editor and schema publication workflow.
