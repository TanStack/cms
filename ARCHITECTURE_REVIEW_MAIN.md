# Architecture review of main

Reviewed 2026-10-10 against freshly fetched `origin/main`, commit `ea583d8c63984e6f907791559eaa14d4cbfcd1f5`. The local `main` branch was two commits behind; this review used a detached checkout of the remote commit. The existing `ARCHITECTURE_REVIEW.md` remains the history of the earlier readiness review.

## Implementation update

**All nine findings are addressed on `fix/main-architecture-invariants`, based on the reviewed main commit.** The original findings below remain as the baseline audit trail. The fix branch adds sixteen permanent regression tests and expands the packed production smoke test. No database schema migration is required.

| Findings | Implemented behavior                                                                                                                                                                                                                   | Permanent verification                                                                                                                          |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| M1       | Session-aware queries return redacted documents after read hooks; populated relations still evaluate rules against the complete source document. API and agent consumers use that result without repeating redaction.                  | `packages/search-cms/tests/cms.test.ts`; existing core/API field-access suites                                                                  |
| M2       | Independent per-config runners become idle, wake after commits and every second for timed work, and stop before storage closes. Automatic use explicitly loads the dispatcher when a production bundler removes unused server exports. | `packages/core/tests/dispatch-lifecycle.test.ts`; `scripts/pack-consumer.mjs` verifies an automatic write-back in a packed production Start app |
| M3       | PostgreSQL pending-slot reads and mutations participate in the document advisory lock; proposal versions are read after acquiring it.                                                                                                  | `packages/store-postgres/tests/invariants.test.ts`: competing decisions and replacement during approval                                         |
| M4       | Singleton writes acquire a collection-wide transaction lock before checking ownership; composite storage delegates that claim to the collection's transaction.                                                                         | PostgreSQL invariants suite plus existing SQLite singleton regression                                                                           |
| M5       | Transactional PostgreSQL batch reads lock relation targets until commit; competing deletion sees the committed inbound reference and conflicts.                                                                                        | PostgreSQL invariants suite across independent adapters                                                                                         |
| M6       | PostgreSQL due schedules use `FOR UPDATE SKIP LOCKED` inside the tick transaction.                                                                                                                                                     | PostgreSQL invariants suite with competing dispatchers                                                                                          |
| M7       | Restore creates each live parent document before its archived revisions.                                                                                                                                                               | PostgreSQL invariants suite: SQLite-to-PostgreSQL history and full PostgreSQL workflow/translation/key restore                                  |
| M8       | Deletion events retain a private authorization snapshot independently of revision retention. That snapshot is absent from event JSON, webhooks, and SSE responses. Missing document context fails closed for document-dependent rules. | PostgreSQL SSE integration test and existing SQLite ownership-deletion suite                                                                    |
| M9       | Delivery attempts and completed/exhausted states persist per handler in outbox JSON. Lower retry ceilings work, completed deliveries are skipped, and a newly added handler starts its own count.                                      | Core lifecycle suite and PostgreSQL restart regression                                                                                          |

Validation of the fixes:

- **668 package unit tests pass across 16 packages**, including 57 PostgreSQL tests and 16 additional regression cases. Existing example suites also pass in the monorepo checks.
- Fresh monorepo CI targets passed across 27 projects with the Nx cache disabled. A final fresh pass of affected packages and root checks passed after the dispatcher refinements. Types, lint, docs, dependency checks, builds, package checks, and the declaration scan are clean; existing lint/example warnings remain non-failing.
- Coverage thresholds pass for core, API, PostgreSQL, and search-CMS. Final core coverage is 86.85% statements, 75.53% branches, 88.66% functions, and 89.44% lines.
- **28 Chromium browser tests pass.** The packed consumer installs, typechecks, builds and boots a production Start app, checks authentication and browser-secret isolation, and confirms automatic event delivery writes back persisted content.
- Exact minimum Node **22.13.0** passes core **272**, API **129**, and CLI **12** tests. Development/package checks used Node 24.3.0 and subsequently 26.11.1; React checks use `NODE_OPTIONS=--no-experimental-webstorage` to avoid the host's experimental global `localStorage` behavior.

Compatibility notes: custom multi-writer adapters should implement optional `lockCollection()` for singleton claims; custom outboxes should persist the optional `data` parameter on `markEventFailed()` to retain per-handler progress. PostgreSQL's documented cascading deletion/history behavior remains: archives containing history for already-deleted documents still require the documented filtering. Cross-database commit coordination and remote deployment/restore drills retain the limitations described in the earlier review.

Fix validation logs are retained under `/tmp/tanstack-architecture-fix-{ci,final-checks,coverage,core-coverage-final,min-node,e2e,pack,dts}.log`. The fix checkout is `/tmp/tanstack-cms-main-review`; the user's feature branch is separate.

## Baseline assessment

The package boundaries remain useful, but the reviewed main commit has PostgreSQL and automatic-event release blockers. Search also introduces a direct field-disclosure vulnerability. Nine executable reproductions fail against the baseline: eight P1 findings and one P2 finding below. P1 means fix before claiming these paths are production-ready; P2 is a bounded contract defect.

## Findings

| ID  | Priority | Finding                                                         | Confirmed outcome                                                                |
| --- | -------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| M1  | P1       | Search hits bypass field redaction                              | An anonymous search response includes an admin-only `secret` field.              |
| M2  | P1       | Automatic dispatch continuously restarts itself                 | One storage access causes eleven empty-outbox polls before the harness stops it. |
| M3  | P1       | PostgreSQL review decisions do not atomically consume proposals | Approval commits a proposal after rejection has completed.                       |
| M4  | P1       | PostgreSQL singleton checks do not claim the collection slot    | Two concurrent creates with different ids both succeed.                          |
| M5  | P1       | PostgreSQL relation validation races target deletion            | A new post commits with a reference to an author deleted during the transaction. |
| M6  | P1       | PostgreSQL cron ticks are not atomically claimed                | Two dispatchers enqueue and execute two distinct events for the same due tick.   |
| M7  | P1       | Revision-bearing archives cannot restore into fresh PostgreSQL  | A one-document full export fails with the revisions foreign-key violation.       |
| M8  | P1       | PostgreSQL deletion SSE loses document authorization context    | A viewer receives the deletion id of a document denied by its read rule.         |
| M9  | P2       | Handler retry limits cannot lower the application default       | `maxAttempts: 1` retries instead of dead-lettering after the first failure.      |

### M1 — Search returns protected document fields

Locations: [search-cms response mapping](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/search-cms/src/index.ts#L183), [core query projection](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/store/query.ts#L267).

`queryDocuments({ session })` computes `visible = redactDoc(...)` but uses it only to derive the title. The result's `doc` remains the complete document. Existing API operations apply their own response redaction; the new `createCmsSearch` adapter forwards that `doc` directly as a hit. Query-field checks protect filters, text queries, and facet requests, but do not protect the returned payload.

Reproduction: commit a published post with `secret: 'private-canary'` and field `access.read: ['admin']`; call the default anonymous `createCmsSearch({ collection }).search({ facets: [] })`. The response includes `hits[0].doc.secret === 'private-canary'`.

Fix: define the session-aware query boundary to return redacted documents after read hooks, then make every response consumer use that contract. Cover anonymous and authenticated viewers, nested groups/blocks, and read-hook transformations. Trusted queries without a session can retain their full-document contract.

### M2 — Default automatic dispatch never becomes idle

Locations: [storage dispatch kick](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/storage.ts#L635), [dispatcher storage access](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/dispatcher.ts#L442), [drain loop](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/dispatcher.ts#L494).

Every `getStorage()` calls `kickDispatch()`. `drain()` calls `runEventDispatch()`, which calls `getStorage()` again. That second kick sees `draining === true` and sets `rerun = true`. Each pass therefore schedules another pass, even with no events. On SQLite this creates a continuous chain of async work; on PostgreSQL it continuously issues database queries.

Reproduction: configure one no-op handler with the default automatic mode, leave the outbox empty, and call `getStorage()` once. The harness changes the config to manual on poll ten to bound execution; eleven claim calls complete. There are no subsequent application reads or writes.

Fix: give dispatcher internals a storage acquisition path that does not schedule dispatch. Trigger dispatch after commits and use an explicit bounded wakeup for due retries/cron. The module-global `draining`/`rerun` flags should become per-config state: a kick for another CMS currently shares the first CMS's runner. Also reconcile the advertised automatic timer with the implementation; the current module contains no timer and its apparent polling comes from this loop.

### M3 — Rejected proposals can still commit on PostgreSQL

Locations: [proposal check](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/store/review.ts#L171), [rejection transaction](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/store/review.ts#L430), [pending deletion](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/store-postgres/src/index.ts#L539).

Approval checks pending existence/version before taking its document lock. PostgreSQL `getPending` is an ordinary read; rejection's read and deletion do not take the document advisory lock. Rejection can therefore remove and audit the proposal while approval is paused after its check. Approval resumes, writes the document, deletes an already-absent pending row, and overwrites the audit record under the same proposal id.

Reproduction: stage an update, pause approval inside its transaction after reading/locking the document, complete rejection, then resume approval. Approval fulfills. The rejection does not prevent the proposed content from being committed.

Fix: use one proposal-claim protocol for approval, rejection, replacement, and draft consumption. Acquire the lock before checking the version, and atomically consume the exact `(id, version)` being decided. Require all transitions to participate; locking only approval's document does not protect against rejection.

### M4 — Singleton ownership is a predicate without a PostgreSQL lock

Locations: [singleton check](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/store/internal.ts#L341), [document advisory lock](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/store-postgres/src/index.ts#L394).

The engine repeats the singleton query inside the write transaction, which works with SQLite's serialized writers. PostgreSQL transactions run concurrently and lock document ids individually. Two new ids do not contend, and both singleton queries can observe an empty collection. No database constraint or collection-level claim prevents both inserts.

Reproduction: use `isSingleton: true`, run two creates with different ids, and synchronize after both transactional singleton reads. Both commits fulfill and the collection contains two documents.

Fix: claim the singleton slot with a collection-level database lock or a unique slot record before testing it. Exercise direct commits and approvals against multiple connections, including two independent adapters/processes.

### M5 — A referenced target can disappear after transactional validation

Locations: [relation existence check](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/store/internal.ts#L280), [PostgreSQL batch read](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/store-postgres/src/index.ts#L402).

Relations are validated using `getDocuments`. Unlike PostgreSQL `getDocument`, this method takes no advisory lock. The adapter's foreign keys cover workflow and translation records, not arbitrary relation values inside document JSON. A writer can validate a target while a deletion checks that there are no inbound committed references, then both transactions commit in that order.

Reproduction: create author `ann`; start a new post referencing `ann`; pause after the transaction's author batch read; delete `ann`; resume the post write. Both operations succeed and the post retains its dangling reference.

Fix: coordinate relation validation and deletion through shared target claims held until commit, with consistent lock ordering. An alternative is a normalized relation index with appropriate database constraints. Merely moving an ordinary SELECT inside the transaction is insufficient. Test nested relations, pending targets, and changes that add a reference while deletion is in progress.

### M6 — Two PostgreSQL dispatchers fire the same cron tick

Locations: [cron transaction](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/dispatcher.ts#L404), [due schedule read and advance](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/store-postgres/src/index.ts#L852).

`dueSchedules` reads rows without locking them. `setScheduleNextRun` updates by id without checking the previous due value. Two transactions can both read the old tick; the second update waits for the first, then still advances the row and inserts its own event. Atomic event claiming later cannot repair this, because there are two distinct event ids.

Reproduction: register an every-minute handler, persist its initial schedule, then run two dispatchers at the same next-minute timestamp with both due reads synchronized. The handler executes twice.

Fix: claim schedule rows using row locks or a conditional advance that returns only the rows this caller won. Enqueue only for those winners. Add a unique logical tick key such as `(handlerId, runAt)` as a backstop. The PostgreSQL event tests currently cover restart and sequential ticks, not this competing tick.

### M7 — Full archive restore violates the PostgreSQL revision foreign key

Locations: [import write order](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/transfer.ts#L225), [revision foreign key](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/store-postgres/src/migrations.ts#L61).

The restore helper inserts supplied revisions before inserting their document. PostgreSQL requires the parent document immediately: the revision foreign key is not deferred. Consequently, restoring into the fresh store required for workflow backups fails even for a live document with one normal revision. This is separate from the documented limitation on importing history for deleted documents.

Reproduction: export one SQLite document with `{ revisions: true, workflow: true }`, then import the archive into empty PostgreSQL. `insertRevision` rejects with `CONFLICT` and the revisions parent foreign-key constraint. The transaction rolls back rather than restoring the backup.

Fix: restore parents before dependent history, or explicitly defer suitable constraints throughout restore. Test full same-adapter and cross-adapter backup/restore, including translations, pending creates, audit entries, and keys. Backup validation should run through the engine, not only adapter CRUD.

### M8 — Cascading deletion removes the snapshot SSE uses for authorization

Locations: [SSE deletion authorization](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/api/src/http.ts#L513), [cascading revision foreign key](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/store-postgres/src/migrations.ts#L65).

For a deletion, SSE authorizes against the latest deletion revision. PostgreSQL intentionally cascades all revisions when the document is removed, including the tombstone just recorded by core. SSE receives no snapshot and evaluates the collection rule with `doc: null`. Rules that allow an absent document for collection discovery now allow events for every deleted document; strict rules instead suppress authorized deletions.

Reproduction: allow collection discovery with `!doc`, but deny reads of the document titled `Hidden`. Open a viewer's events stream and delete that document. The stream includes its `hidden` id. The existing ownership-deletion SSE regression runs on SQLite, whose tombstone survives.

Fix: preserve a server-only authorization snapshot with the deletion event independently of revision retention. Never serialize that snapshot into the public SSE payload. Alternatively, retain the required tombstone on every stable adapter. Document-history retention can vary only if downstream authorization no longer depends on it.

### M9 — Per-handler retry limits only increase the default

Location: [delivery attempt calculation](https://github.com/TanStack/cms/blob/ea583d8c63984e6f907791559eaa14d4cbfcd1f5/packages/core/src/server/dispatcher.ts#L316).

Delivery starts with the application's limit, then takes `Math.max` with every active handler's limit. A handler can increase but cannot decrease the default of ten attempts. Furthermore, attempts belong to the event rather than an individual handler, so handlers sharing an event cannot have independent ceilings.

Reproduction: set one throwing handler to `maxAttempts: 1` with the application default unchanged. The first dispatch reports a retry and zero dead letters.

Fix: at minimum honor the override for a single-handler event. For an independently configurable handler contract, persist delivery progress and retry state per `(eventId, handlerId)` and stop rerunning handlers whose delivery is complete or exhausted.

## Architectural implications

The domain/transport/UI/storage split is still a good foundation. Core remains independent of React and Start; transport definitions share operations; the search core is CMS-independent and validates its filter language; PostgreSQL parameterizes queries and supports real rollback and advisory locks; document event facts are persisted in content transactions. None of the findings requires replacing those boundaries.

Three contracts need to become explicit:

1. **Authorized reads must produce safe response data.** A query API that accepts a session but returns unredacted documents invites each new consumer to repeat policy. Put response redaction and document visibility in one place, with clearly separate trusted internal reads.
2. **Atomic rollback does not establish every concurrency invariant.** The engine relies on SQLite's broad writer serialization for collection predicates, relation checks, and proposal transitions. PostgreSQL legitimately permits independent writers. Define adapter operations for logical claims/conditional transitions, or require an isolation model with an explicit conflict/retry contract. Generic transactions alone do not describe the needed guarantees.
3. **Storage retention is part of domain behavior.** Revision cascades affect restoration, authorization, document-id reuse, and recovery, not just database cleanup. The stable adapter contract needs a workflow-level compatibility matrix, in addition to CRUD conformance.

The event dispatcher should have an explicit lifecycle: per-instance runner state, commit-triggered wakeups, a bounded timer for future work, shutdown, and independent delivery progress. Storage acquisition should not implicitly schedule the dispatcher that is acquiring it.

The new search package separation is coherent, but several public packages contain only a small adapter or wrapper. Before freezing their public APIs, decide whether independent publishing is a real requirement; package count creates versioning and compatibility work. This is a design consideration, not a release blocker.

## Verification and evidence

Local execution used Node `24.3.0`, pnpm `11.9.0`, and an isolated PostgreSQL `14.23` instance on localhost port `55439`. No production data or external service was used. The feature branch received only this report; the reviewed source and temporary tests are in `/tmp/tanstack-cms-main-review`.

| Check                                                                                   | Result                                   | Limits                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing package unit suites                                                            | **652 passing tests across 16 packages** | Fresh runs, including 48 PostgreSQL tests; no Nx cache. React's initial run hit Node's experimental `localStorage` behavior; all 58 React tests passed on rerun with `NODE_OPTIONS=--no-experimental-webstorage`. |
| Targeted architecture reproductions                                                     | **9 failing invariant assertions**       | Real PostgreSQL connections; explicit gates delay reads to expose valid transaction interleavings. The auto-dispatch reproduction is bounded by switching to manual mode.                                         |
| Source and previous-review comparison                                                   | Completed                                | Focus on changes since `a7dd568`: PostgreSQL, events/hooks, and faceted search; checked their integration with existing access, review, scheduling, backup, and SSE code.                                         |
| Builds, type/lint/coverage gates, browser E2E, packed production app, remote deployment | Not rerun                                | Passing unit suites do not establish those checks or production readiness.                                                                                                                                        |

Evidence retained for this workspace session:

- [Original reproduction harness](/tmp/tanstack-main-review-invariant-repro.test.ts).
- [Reproduction output](/tmp/tanstack-main-review-repro.log).
- [Package-suite output](/tmp/tanstack-main-review-all-unit.log).
- [Successful UI rerun](/tmp/tanstack-main-review-ui-unit.log).
- [Standalone PostgreSQL-suite output](/tmp/tanstack-main-review-postgres.log).

The original reproduction tests are temporary diagnostics. They assert the required behavior and are expected to fail on the reviewed baseline commit. Their PostgreSQL factory uses the isolated localhost port above; change it if rerunning elsewhere. To reproduce the baseline, create a checkout of `ea583d8`, install its dependencies, and copy the harness into that checkout's `packages/core/tests/architecture-main-review.test.ts` so its relative imports resolve. The race gates target the original implementation; use the permanent regression suites to verify the fixes.

The temporary PostgreSQL instance can be restarted with:

```sh
pg_ctl -D /tmp/tanstack-main-review-pg -l /tmp/tanstack-main-review-pg.log -o '-p 55439 -h 127.0.0.1' start
pg_ctl -D /tmp/tanstack-main-review-pg stop
```

## Recommended implementation order

1. Close M1 and M8 at the read/event authorization boundary, and fix M2 so automatic mode can safely run.
2. Make proposal, singleton, relation, and schedule claims explicit; close M3–M6 with the same invariants exercised against SQLite and PostgreSQL. Include multiple connections and independent adapter instances.
3. Restore full archives through the engine on every stable writable adapter; close M7 and settle deleted-history retention deliberately.
4. Fix M9 and define delivery state per handler before promising independent retry settings.
5. Run the complete release gates and the deployment/restore drills from the earlier review on the final fixes. The prior readiness assessment should not be carried forward to PostgreSQL or automatic events until these regressions are closed.
