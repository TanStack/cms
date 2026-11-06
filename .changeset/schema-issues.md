---
'@tanstack/cms-core': minor
---

`schemaIssues(collection, doc)` returns what the server's schema checks report for a document, as `{ path, message }` issues, without saving it. It covers types, `required`, `min`/`max`, formats, options, and `required` on visible conditional fields, after the same derived-field fill as a write. Custom `validate`, relation targets, `unique`, hooks and access stay server-side. The write path runs the same functions, so a form that checks with it before saving agrees with the server.
