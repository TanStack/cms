---
'@tanstack/cms-store-postgres': minor
'@tanstack/cms-core': minor
---

Add a PostgreSQL storage adapter with pooled connections, configurable table
prefixes, JSONB filters, indexed substring search, cascading document foreign
keys, transactional outbox primitives, savepoints, and locked up/down migrations.

Add optional count/groupBy aggregation capabilities to the storage contract and
built-in adapters. Unlink translations and record deletion revisions before
removing their document so adapters with cascading history can commit deletions.
