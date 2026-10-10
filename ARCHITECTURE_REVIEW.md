# Architecture and 1.0 readiness review

Reviewed 2026-10-10 against `8e1ade7`. Publishing, release automation, npm tags, and version bumps are outside this review.

**Working-tree assessment: the implementation blockers below are addressed for the stable Node/React stack.** The original findings are retained as an audit trail. D1 remains explicitly experimental; cross-database commits and in-process event delivery have documented limits. This is an RC candidate, subject to production deployment drills and the existing two-week RC soak, rather than an unconditional production certification.

## Implementation update

| Finding                       | Resolution                                                                                                                                                                                                                                                                                                                                | Permanent verification                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| R1: document authorization    | Document context is checked for reads, writes, deletion, publishing, review, revision/translation access and relation population. Lists filter before paging/counting; final commits recheck supplied sessions. Deleted-document SSE events authorize against deletion revisions.                                                         | `packages/api/tests/readiness.test.ts`, `packages/api/tests/events.test.ts`, `packages/core/tests/readiness.test.ts` |
| R2: field disclosure          | Summaries/columns use complete documents for redaction; hidden-only search matches never contribute to totals/cursors. Function-protected fields cannot be probed through filters or sorts. AI inputs/results, relationship/media usage and conflict details preserve field privacy; uniqueness errors do not echo private stored values. | API readiness and AI tests, existing nested field-access suite                                                       |
| R3: reviewed deletion         | Direct and reviewed deletes share transactional reference checks, including pending references, translation unlinking, revisions and audit. Forced reference deletion is separate from stale-revision override.                                                                                                                           | Core readiness and reference suites                                                                                  |
| R4: review races              | Unique pending slots, transactional coalescing and monotonically increasing proposal versions. Decisions and editor saves can compare the version actually shown to the user. Agents read the latest pending draft, but their edits remain agent proposals requiring review.                                                              | Core readiness tests and migration tests                                                                             |
| R5: singleton/scheduler races | Singleton slots and current schedules/revisions are rechecked inside write transactions. Losing sweeps emit no revisions/events and cannot overwrite newer edits.                                                                                                                                                                         | Core readiness tests                                                                                                 |
| R6: bounded bodies            | CMS HTTP/MCP handlers count streamed bytes and cancel over-limit bodies. Application-wide Start body parsing remains a host/proxy responsibility.                                                                                                                                                                                         | API readiness tests                                                                                                  |
| R7: partial-save data loss    | `saveDoc` merges partial input into the stored document or existing human draft while protecting hidden fields and checking revisions.                                                                                                                                                                                                    | API readiness tests and client mutation suite                                                                        |
| R8: instance isolation        | Event listeners are scoped to config identity and session caches to both request and config. DB caches/subscriptions are scoped to client identity, with explicit `cacheScope` available.                                                                                                                                                 | API event isolation and client cache tests                                                                           |
| R9: transaction contract      | Adapters declare atomic, batch or composite semantics. D1 requires `batch()` and is outside the stable 1.0 promise. Each writable collection adapter now participates in transactions; independent database commits are not coordinated.                                                                                                  | Shared adapter conformance and D1-specific tests                                                                     |

Additional fixes include SSE reconnect/refetch, DB optimistic revision checks and staged-write notifications, workflow-complete JSON backups, lazy libSQL credentials, final hook-result validation, and aligned on-page-editor stability documentation. Minimum-Node testing exposed missing FTS5 in Node 22.13: SQL scan fallback now preserves functionality, and CI verifies a database written on modern Node can be edited on the minimum runtime.

Schema migrations 6 and 7 add pending-slot uniqueness and proposal versions. Duplicate existing proposals fail migration without being discarded; back up and resolve them before upgrading. The initial review's singleton harness used the wrong option (`singleton`); the permanent regression uses `isSingleton` and confirms the race on the baseline implementation.

## Implementation verification

| Check                            | Result                                                                                                                                                     | Scope or limitation                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Fresh CI targets                 | Passed across 18 projects with Nx cache disabled; types, lint, documentation, package checks, unit tests and builds                                        | Local workspace and examples; existing non-failing example/Vite shutdown warnings remain  |
| All package tests on Node 24.8.0 | **502 tests in 50 files passed** across eight packages                                                                                                     | Includes 45 additional tests versus the baseline                                          |
| Minimum Node 22.13.0             | Core **248**, API **129** and CLI **12** tests passed                                                                                                      | Current-to-minimum SQLite write/edit/search fixture also passed                           |
| Coverage                         | Fresh coverage thresholds passed for all eight packages                                                                                                    | Does not replace deployed-service testing                                                 |
| Browser suite                    | **28 Chromium tests passed** during implementation, including accessibility and editor flows                                                               | Workspace development server; existing browser fetch warnings remain                      |
| Packed consumer                  | Fresh tarballs install/typecheck; production Start app builds, boots, rejects anonymous writes, accepts authenticated writes and renders persisted content | Browser assets scanned for the server credential canary; no publishing or deployment      |
| Storage benchmarks               | 10,000- and 100,000-document checks passed during implementation                                                                                           | Single local SQL adapter; not the authorization scan path or cross-adapter/cloud workload |
| Declaration scan                 | Clean: **109 declarations across eight packages**                                                                                                          | Built package outputs                                                                     |

## Architecture

```mermaid
flowchart TD
  Config[App: defineCms schema and plugins] --> Core[Core schema and domain engine]
  React[React admin and public routes] --> Start[Start server functions]
  App[App components and TanStack DB] --> Client[Typed fetch client]
  Client --> HTTP[Versioned HTTP API]
  Agents[In-app AI, MCP and WebMCP] --> Tools[Agent operations]
  Start --> Registry[API operation registry]
  HTTP --> Registry
  Tools --> Core
  Registry --> Auth[Session, permissions, access and request checks]
  Auth --> Core
  Core --> Workflow[Committed documents, pending changes, revisions and audit]
  Workflow --> Storage[StorageAdapter]
  Storage --> SQL[Shared SQLite storage implementation]
  SQL --> Drivers[Node SQLite, libSQL and D1 drivers]
  Storage --> Markdown[Read-only Markdown]
  Core --> Media[MediaAdapter: local disk or S3]
  Core --> Events[In-process events, SSE and webhooks]
```

### Package responsibilities

| Package                            | Responsibility                                                                               | Important boundary                                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `cms-core`                         | Schema, config, roles, validation, workflow, revisions, scheduling, adapters, SEO and events | Browser-safe root; trusted server APIs under `/server`. Storage implements persistence, not business policy.            |
| `cms-api`                          | Built-in and application operations, HTTP/OpenAPI, Start functions, MCP, AI orchestration    | Transport entry points resolve sessions and enforce declared access. Agent tools also pass through the core dispatcher. |
| `cms-client`                       | Fetch client, inferred document types and TanStack DB bindings                               | DB writes use CMS operations. The built-in admin uses Start functions directly, rather than TanStack DB.                |
| `cms-ui-react`                     | Admin UI, public rendering, on-page editing, packaged routes and Vite integration            | Routes are compiled into the consuming Start app; the Vite plugin ensures dependency transformation.                    |
| `cms-store-libsql`, `cms-media-s3` | Alternative persistence and media backends                                                   | Share core domain behavior through adapter contracts and conformance suites.                                            |
| `cms-cli`                          | Scaffolding, migration, seed, export/import and backup                                       | Trusted administrative process loading the application's configuration.                                                 |
| `cms-ui-svelte`                    | Svelte bindings and rendering helpers                                                        | Explicitly experimental and outside the 1.0 guarantee.                                                                  |

### Configuration and runtime

`defineCms()` registers the application's schema. Plugins contribute collections, blocks, field types, operations, routes and event listeners; conflicting plugin names are rejected. Module augmentation infers collection document types for consumers. `runWithCmsConfig()` uses server-side async context for concurrent configurations, while the browser uses the global registry.

The default deployment is one Node application with SQLite in WAL mode and local media on a persistent volume. libSQL and S3 support shared persistence. D1 is exposed as an experimental SQL driver, whose transaction model differs materially from Node SQLite/libSQL. Collections may choose separate adapters; composite transactions enlist each writable adapter but cannot coordinate independent database commits atomically.

The store holds committed documents separately from pending changes. Editors save published documents as drafts until publishing; authors and agent tools stage changes for review. Commits record revisions, and review decisions record audit entries. Scheduled transitions run on store access, with an explicit sweep available for cron. Content migrations are distinct from database schema migrations.

Public reads deliberately serve published documents anonymously even when collection-level admin read access is denied. Field `access.read` is the boundary for sensitive values in those public documents. Direct core store functions and import/backup APIs are trusted server APIs: callers must not expose them as request handlers without the operation/access boundary.

### What is already strong

- React, transport, domain, persistence and media responsibilities have useful package boundaries. Core does not depend on React or Start.
- Shared operation definitions reduce divergence across Start, HTTP and agent surfaces; input schemas, error codes and OpenAPI are already present.
- Production authentication defaults fail closed. API keys are hashed, role-based and collection-scoped; recursive field protection exists for groups, arrays and blocks.
- SQLite/libSQL have real transaction support, database uniqueness constraints and shared adapter conformance tests. Schema and content migrations have rollback tests.
- Optional AI/MCP/image dependencies are loaded lazily. There are tests for absent optional peers and packaged consumer imports/types/runtime behavior.
- CI includes checks, coverage thresholds and deltas, minimum Node, browser/a11y tests, packaged consumption and store benchmarks.

The main architectural weakness is **duplicated policy around otherwise shared storage**: direct writes, staged approvals and scheduling implement separate finalization paths, while individual operations separately decide when to pass document context, redact summaries, and apply collection rules. Passing through the same transport registry does not ensure these domain invariants remain consistent.

## Original release blockers

P1 means resolve before the supported 1.0 contract is frozen. Evidence below comes from executable reproductions against source modules, with in-memory SQLite. The D1 reproduction uses an auto-committing SQLite-backed binding with atomic `batch()`, not a deployed Cloudflare database.

### R1 — P1: Document-dependent authorization is not enforced consistently

Locations: [API operations](packages/api/src/ops.ts), especially `getDocument`, `deleteDoc`, `getDocEditorMeta`, review operations and `canPublish`; [agent dispatcher](packages/core/src/server/cms-ops.ts).

Several checks evaluate collection predicates without the document. For example, `getDocument` checks read access before loading the document and never evaluates the rule again against the result; `deleteDoc` similarly omits the stored document. Agent dispatch performs a collection action check without the existing document. `saveAsHuman` does pass document context for create/update, making behavior differ by action and surface.

Reproduction: an editor Alice reads and deletes Bob's document under the rule `({ doc, session }) => !doc || doc.owner === session.user?.id`. The absent-document branch allows collection navigation; it must not authorize the final action against Bob's document. Both operations succeed. A strict predicate that denies absent documents instead makes collection navigation/listing fail rather than providing per-document filtering.

**Release gate:** define collection-level discovery versus document-level authorization explicitly; evaluate final read/update/delete/publish/review actions against stored documents. Apply equivalent rules to lists, revisions, review queues, bulk actions and agent operations, with correct pagination/counts. Add ownership tests across transports, including a user trying to change the field the predicate checks.

### R2 — P1: Summaries and search leak fields that are unreadable

Locations: [summary generation](packages/core/src/server/store/read.ts), [summary operation](packages/api/src/ops.ts), [agent search](packages/core/src/server/cms-ops.ts).

Document redaction is present, but summary titles are derived from the original document. Full-text search queries stored JSON including hidden fields. The agent search repair removes hidden-only matches on the current page, then subtracts only those matches from the database's global total.

Reproductions:

- A viewer searches `listDocumentSummaries` for `hidden-canary`, a value present only in an admin-only field. The response returns the document id and `total: 1`.
- A title field with `access.read: ['admin']` appears as `title: 'Secret title'` in the viewer's summary.
- With two hidden-only matches, agent search at `limit: 1` returns `items: []`, `total: 1`, and a next cursor, revealing matches outside the page.

**Release gate:** derive titles, columns and search results from readable values; do not reveal hidden matches through totals, cursors or ordering. Test admin lists and agent/MCP search on multiple pages. Field predicates must receive the complete stored document, including when producing projected list columns.

### R3 — P1: Review approval bypasses deletion invariants

Locations: [direct deletion](packages/core/src/server/store/write.ts), [approval deletion](packages/core/src/server/store/review.ts).

Direct deletion refuses inbound references and unlinks translations. Approval of a staged delete uses a separate path that deletes the document directly without the reference guard or translation unlinking.

Reproduction: post `one` references author `ann`. Direct `deleteDocument('author', 'ann')` returns `CONFLICT`; stage the same deletion and approve it, and the author is deleted while the post retains `author: 'ann'`.

**Release gate:** share final deletion behavior between direct and reviewed writes. Recheck references when approval commits, including references introduced after staging; make intentional forced deletion explicit and audited. Verify translation cleanup and its revisions for both paths.

### R4 — P1: Pending writes and decisions are not an atomic state machine

Locations: [staging and decisions](packages/core/src/server/store/review.ts), [pending persistence](packages/core/src/storage/sql-storage.ts), [pending schema](packages/core/src/storage/migrations.ts).

Staging reads an existing pending entry and then writes outside a transaction. The database has a non-unique lookup index on `(collection, doc_id)`. Approval reads the proposal before hooks, then checks the live document's revision inside its transaction; it does not recheck that this proposal still exists and is the same proposal. Rejection similarly reads before its transaction.

Reproductions:

- Two simultaneous proposals for the same document produce **two pending entries**, despite the documented coalescing behavior.
- Pause an approval in `beforeChange`, reject the proposal, then resume approval: the rejected content is committed.

**Release gate:** add a unique pending slot and transactional upsert/coalescing, with a migration policy for existing duplicates. Give proposals a version or immutable identity that approval/rejection atomically consumes. A decision against a removed or superseded proposal must conflict. Test simultaneous approve/reject, proposal replacement during approval, and stale draft saves.

### R5 — P1: Singleton creation and scheduled transitions race

Locations: [direct commits](packages/core/src/server/store/write.ts), [singleton guard](packages/core/src/server/store/internal.ts), [scheduler](packages/core/src/server/store/scheduling.ts).

Singleton slot checks run before the commit transaction and are not repeated inside it. Scheduling loads due rows and runs hooks against that snapshot, then writes a new revision without rechecking current state, schedule or revision inside the transaction.

Reproductions:

- Two simultaneous commits with distinct ids into a singleton collection both succeed; the collection contains **two documents**.
- Two sweeps of the same scheduled document both transition it; its revision advances from 1 to 3. This contradicts the production guide's claim that concurrent sweeps are idempotent.

**Release gate:** enforce singleton ownership and schedule claims transactionally, with database protection where multiple processes write. A sweep must skip a row that another sweep already handled or an editor changed. Test duplicate sweeps and an edit/delete while a sweep is paused; assert one revision/event per actual transition and no overwritten newer content.

### R6 — P1: The JSON body limit does not bound bytes or buffering

Location: [HTTP JSON reader](packages/api/src/http.ts), `readJson`.

The reader calls `request.text()` before checking length and compares JavaScript string length with a byte limit. Requests without a trustworthy `Content-Length` can be buffered fully before rejection. Operation requests read/parse input before resolving authorization.

Reproductions with `maxJsonBytes: 100`:

- A valid JSON body of 95 UTF-16 code units but **135 UTF-8 bytes** is accepted with HTTP 200.
- A streamed 1,000-byte body is completely consumed before returning HTTP 413.

**Release gate:** count streamed bytes and cancel immediately above the configured bound, then decode and parse the bounded body. Reuse the bounded upload reader where appropriate. Test non-ASCII JSON, absent/false content lengths, chunked bodies and unauthenticated requests; also review MCP and Start transport limits for equivalent protection.

### R7 — P1: The typed client's partial save can erase other fields

Locations: [client save contract](packages/client/src/client.ts), [save operation](packages/api/src/ops.ts), [commit merging](packages/core/src/server/store/write.ts).

`CmsCollectionClient.save` accepts `Partial<TDoc>` but forwards that object as the complete document. The engine starts with empty defaults and supplied fields, preserving only selected metadata from the existing document.

Reproduction: save `{ title: 'Partial' }` to a document whose body is `'Keep me'`; the committed body becomes `''`.

**Release gate:** choose and document patch versus replacement semantics before 1.0. Either merge partial input with the stored document safely or require a complete document in types and clearly expose a separate patch API. Tests must prove that omitted fields have the declared behavior, hidden fields remain protected, and revision conflicts work.

### R8 — P1 for multiple configurations: Events cross CMS boundaries

Locations: [global event listeners](packages/core/src/server/events.ts), [SSE handler](packages/api/src/http.ts), [scoped config](packages/core/src/config.ts).

The event bus is global to the process. An SSE listener does not capture its configuration and `canSeeEvent` reads the configuration active at emission time. The API handler supports explicit configurations, and `runWithCmsConfig` advertises concurrent CMS instances.

Reproduction: open an authenticated `post` stream for configuration A, then commit a `post` in independent configuration B. A's stream receives B's document id.

**Release gate:** scope listener registration and event emission to CMS identity, and bind SSE authorization to its original configuration. Test two configurations sharing collection names. Until fixed, do not claim safe isolation for multiple CMS instances in one process.

### R9 — P1 contract decision: D1 cannot satisfy the advertised transaction abstraction

Locations: [adapter contract](packages/core/src/storage/types.ts), [D1 executor](packages/core/src/storage/d1.ts), [D1 documentation](docs/architecture/storage.md).

`StorageAdapter.transaction` promises atomic completion/rollback. The D1 executor flushes queued writes whenever a read occurs; a later callback failure discards only writes not yet flushed. Its local mutex also cannot protect read/check/write sequences from other Worker isolates. Read-first/write-last preserves a batch of writes, but does not make the earlier checks part of the same database transaction.

Reproduction: queue an insert, read the table, then throw within `d1Driver.transaction`. The inserted row remains after the transaction rejects. The documentation acknowledges the read-flush limitation, but the interface and generic conformance test still promise full callback atomicity.

Cloudflare documents transactional rollback for the statements within one `batch()` call: [D1 Database API](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch). The adapter's broader callback guarantee is therefore an architectural inference that is not supported by its implementation.

**Release gate:** either keep D1 explicitly experimental for 1.0, or introduce capabilities/atomic write plans with conditional database operations that enforce required invariants in one batch. Require `batch`; the optional fallback executes statements separately. Add write/read/failure conformance and concurrent independent-driver tests. Do not label generic callback transactions atomic on D1.

## Additional review observations

These observations describe the baseline. DB isolation/concurrency, reconnect behavior, backup workflow state, final validation, lazy libSQL options, packed production boot and documentation consistency are now addressed as described above. Cross-instance event fan-out, cross-database commit coordination, actual cloud deployment/restore drills and ongoing API compatibility monitoring remain operational or follow-up work.

| Area                    | Finding                                                                                                                                                                                                                                      | Recommended disposition                                                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TanStack DB isolation   | Query keys and live subscription deduplication use only `['cms', collection]` / collection name. Different API origins or identities sharing a QueryClient can collide.                                                                      | Include explicit CMS/identity scope in cache keys and subscriptions; define logout cache invalidation.                                                                               |
| TanStack DB concurrency | `onUpdate` publishes a complete stale row without `expectedRevision`; mutation handlers ignore `staged` outcomes.                                                                                                                            | Forward the original revision and define staged mutation reconciliation. Verify two clients editing a stock count concurrently.                                                      |
| SSE reliability         | The client subscription makes one streaming request and silently stops on disconnect.                                                                                                                                                        | Add bounded reconnect/backoff and refetch on reconnect, or clearly require polling for recovery. Provide automatic cleanup integration.                                              |
| Backup completeness     | JSON fallback contains committed documents, revisions and media metadata, but omits pending drafts/review proposals, audit and API keys. Export/media reads are not one consistent snapshot.                                                 | Define content export versus disaster recovery guarantees, preserve pending workflow state in backups, and test restore into a fresh instance.                                       |
| Cross-adapter semantics | Composite transactions delegate to one primary adapter; writes on another adapter are outside rollback. Cross-adapter queries load all matching rows before global paging.                                                                   | Retain the documented limitation, forbid operations requiring atomicity across stores, and add explicit capability/error behavior. Scope performance claims to a single SQL adapter. |
| Final validation        | Direct commit validates before `beforeChange`; approval and scheduling also have their own hook/validation ordering.                                                                                                                         | Define whether hooks may produce invalid documents; validate the final committed shape and reference/unique invariants consistently.                                                 |
| API surface             | The semver policy covers every exported entry point, including low-level drivers and broad server exports.                                                                                                                                   | Inventory the exact stable surface before RC; use experimental namespaces for contracts still changing. Add API/type compatibility baselines.                                        |
| Browser/server config   | One isomorphic config holds both schema and server options. libSQL accepts immediate string credentials, while documentation warns against module-level secret reads.                                                                        | Add a clear server-only configuration seam or lazy libSQL options and a browser bundle secret-canary test. Do not treat laziness alone as proof against bundle leakage.              |
| Support evidence        | Packed-consumer CI checks imports/types/headless runtime, but does not build and boot a packed Start app. Browser tests run the workspace development app. Cloudflare, remote Turso, actual S3/R2 and Docker are not deployment-tested here. | Add a packed production Start smoke test and real adapter/restore drills for claimed supported topologies.                                                                           |
| Documentation           | The upgrading policy says on-page editing is stable; the on-page tutorial and parts of the API/comparison docs still call it experimental.                                                                                                   | Resolve the contract and align docs before freezing it.                                                                                                                              |

In-process SSE, best-effort webhooks, traffic-driven scheduling, unbounded revision retention and a single sitemap are documented operating limits, not automatic reasons to add infrastructure for 1.0. A durable outbox, distributed event bus, additional databases, full Svelte parity or a wholesale instance-based core rewrite can remain later work if the supported scope is stated accurately.

## Baseline verification

| Check                                                                  | Result                                                                                | Limit                                                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm test:ci` with `NX_DAEMON=false NX_NO_CLOUD=true`                 | Passed: 67 tasks across 18 projects; dangling declarations scan clean                 | All 67 Nx tasks were restored from local cache. This is not a fresh full CI run.                            |
| `pnpm --filter './packages/**' --workspace-concurrency=2 run test:lib` | Fresh run: **457 tests in 48 files passed** across all eight packages                 | Existing suites do not cover the failing invariants above.                                                  |
| `pnpm test:e2e`                                                        | Fresh run: **28 Chromium tests passed**, including accessibility and editor flows     | Workspace dev server, not packed production output; browser console contains fetch warnings during the run. |
| Additional source-level harness                                        | Reproduced R1–R9, including both races grouped in R4/R5 and multi-page search leakage | D1 uses a local behavioral mock; no external services or production data.                                   |

Local execution used Node `24.3.0` and pnpm `11.9.0`; `.nvmrc` asks for `24.8.0`. Minimum-node tests, fresh coverage, performance benchmarks, packed install/build, cloud deployment and backup restore drills were not rerun in this review.

The temporary reproduction harness and logs are available in this checkout session under `/tmp/tanstack-cms-readiness-repro.mts` and `/tmp/tanstack-cms-readiness-{repro,unit,e2e,ci}.log`. The scenarios above describe the fixtures and expected fixes so they can become permanent regression tests without retaining a script that merely prints known failures.

## Remaining release gates

1. Run authenticated production deployment and restore drills on the actual supported hosts and cloud services. Local packed production boot and local backup restoration pass; remote Turso, actual S3/R2 and Docker deployment have not been exercised here.
2. Quiesce writers during full database/media backups when a coordinated snapshot is required; use shared rate limiting and the documented reconciliation strategy when deploying multiple instances.
3. Review/freeze the documented stable surface, retain D1/Svelte/WebMCP exclusions, and complete the existing two-week RC soak with no open blockers. Publishing remains outside this task.

## Original implementation sequence

1. **Close authorization and disclosure gaps first:** R1, R2, R6 and R8. Exercise ownership, field secrecy and identity isolation through HTTP, Start, MCP and agent tools.
2. **Unify final write/delete policy and make workflow transitions atomic:** R3, R4 and R5. Keep hooks outside long-held locks where necessary, then recheck versions, proposal identity, references and singleton/schedule ownership when committing.
3. **Freeze honest adapter and client contracts:** R7 and R9; decide partial-save behavior, D1 stability, cross-adapter guarantees, DB revision handling and staged mutation outcomes.
4. **Prove production operation:** packed Start production build/boot; authenticated writes; current/minimum Node; restore with pending drafts; remote libSQL and S3/R2 smoke tests for supported deployments. Run the fresh CI, coverage and benchmark gates on the final revision.
5. **Enter RC only with these gates closed:** align docs and stable export inventory, then apply the existing two-week no-open-blocker RC policy. Publishing remains a separate concern.

Runtime fixes, regression tests, migrations, CI smoke coverage and documentation updates are now present in the working tree. No packages were published and no deployment was performed.
