---
'@tanstack/cms-core': patch
---

Harden transactional `beforeCommit` hooks for generated writes, legacy documents, scheduled unpublishes, and adapters without atomic rollback.
