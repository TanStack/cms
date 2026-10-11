---
'@tanstack/cms-core': patch
'@tanstack/cms-api': patch
'@tanstack/cms-store-postgres': patch
'@tanstack/search-cms': patch
---

Close authorization, workflow, and event-delivery gaps found in the main
architecture review. Session-aware queries now return redacted documents, and
deletion SSE uses private authorization context independent of history retention.
Postgres transactions coordinate proposal decisions, singleton ownership,
relation targets, and cron ticks. Full live-document archives restore their
history after creating parent documents.

Automatic dispatch now becomes idle, runs independently per CMS configuration,
wakes for commits and timed work, and stops before storage shutdown. Persisted
handler delivery progress honors independent retry ceilings and skips completed
or exhausted deliveries on later retries.
Initialize the dispatcher explicitly on automatic use, so production bundlers
can tree-shake unused server exports without removing automatic event delivery.

Custom multi-writer storage adapters should implement `lockCollection()` for
singleton claims. Custom outbox implementations should persist the optional
`data` argument to `markEventFailed()` to retain handler progress across retries.
