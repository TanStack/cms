---
'@tanstack/cms-store-postgres': minor
'@tanstack/cms-core': minor
---

Add the events & hooks system. Synchronous collection hooks gain the
`preValidate` / `postValidate` / `preDelete` / `postRead` stages (the existing
`beforeValidate` / `beforeChange` / `beforeDelete` / `afterRead` names stay as
aliases). A new durable async event system delivers `defineEventHandler`
handlers after commit: event rows are written to a transactional outbox in the
same transaction as the content change, then claimed and delivered at-least-once
with exponential backoff, dead-lettering, and per-handler auto-disable. Handlers
write back through a capability-scoped system-actor client, with causation-depth
loop prevention, and can run on a cron schedule.

Implement the outbox storage surface (`OutboxOps`) for the SQLite-family and
Postgres adapters (Postgres uses `FOR UPDATE SKIP LOCKED` for safe
multi-instance claims); adapters that omit it fall back to in-process delivery.
