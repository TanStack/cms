---
'@tanstack/cms-client': major
---

Upgrade the optional TanStack DB integration to `@tanstack/db` 1.0.0-rc.1.8 and `@tanstack/query-db-collection` 1.5.4. Consumers of `@tanstack/cms-client/db` must upgrade their TanStack DB dependencies to the matching versions. Mutations now refresh the collection after CMS writes; a failed refresh is reported as a sync error rather than a failed write.
