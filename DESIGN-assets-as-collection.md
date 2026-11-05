# Design: Assets/Blobs as a First-Class Collection

Architectural pass for the deferred Tier 1 item in [1.0-ROADMAP.md](./1.0-ROADMAP.md):
"media as a first-class collection." Scope decision (made): **generalize to
arbitrary blobs/files**, with images as a specialization. Model decision: left
to the research — this doc makes the recommendation.

Status: **approved**. Phase 1 shipped. Phases 2–3 shipped (orphan-sweep job,
focal-point-aware transforms, `image` formalized as the URL-valued image-asset
specialization, `media`-table dual-read removed — table + migration retained).

### Resolved decisions

- **Assets are governed like content.** Edits/uploads by users without publish
  rights stage to `/review`; no special-case bypass. (Chosen over immediate
  commit — maximal consistency with the governance thesis.) See §6.1 for the
  upload-UX implication and its resolution.
- **Focal point / art-directed crops: phase 3** (model carries `focalPoint`
  now; the transform pipeline honors it later).
- **Build order**: design committed, then phase 1 (asset collection + `asset`
  field type + `/api/media/<id>` resolver via asset docs, `image` still works).
- **No codemod / no deprecation period — the CMS is unreleased.** There are no
  existing apps to migrate, so `image` can be folded into `asset` (or removed)
  with a hard change rather than an opt-in codemod + deprecation window. The
  `media`-table dual-read and the "`image` is a deprecated alias" framing are
  **transitional conveniences to be removed before 1.0**, not long-term
  compatibility surface.

---

## 1. Problem

Media is a _parallel_ subsystem, separate from the document engine:

- Its own flat `media` table keyed by `id` only (`putMedia`/`getMedia`/`listMedia`/`deleteMedia`), not the multi-collection `documents` table.
- Bytes in a `MediaAdapter` (local/S3) keyed by an opaque `key`; metadata in the `media` row.
- `image` fields store a bare URL **string** (`/api/media/<id>`) on the document.
- Where-used is a **substring scan** (`findDocumentsContaining("/api/media/<id>")`) — slow and fragile.
- **No** revisions, **no** trash/soft-delete, **no** review gate, **no** audit, **no** per-collection access, **no** structural references. Hard delete only.

Consequences: no central asset editing with history, no restore of a deleted
asset, no governance on asset changes, metadata (alt/caption/credit/tags) can't
be edited once and reused, and "what uses this file?" is a string match.

Meanwhile the document engine _already has_ every one of those capabilities —
and wave 1/2 just extended it with soft-delete and (pre-existing) structural
`findReferences`.

## 2. The two enablers that make this cheap

The research surfaced two facts that change the cost calculus:

1. **The `documents` table is already multi-collection** — keyed by
   `(collection, id)`. A new `asset` collection is just another collection in
   the same table. No new document store, no fragmentation.
2. **`findReferences(collection, id)` already exists** (`server/store/read.ts:668`),
   is exported, used by an op, **session/access-aware**, and scans `relation`
   fields _including those nested in groups, arrays, and blocks_. This is
   exactly the structural where-used an asset collection needs — already built
   and tested.

So "asset as a real document" does **not** mean rebuilding revisions, trash,
audit, access, review, query, or where-used. It means _reusing_ them.

## 3. Recommendation

**Asset = a first-class, built-in document collection, generalized to blobs.
Bytes stay in the `MediaAdapter`. Documents reference assets through a new
`asset` relation field. The portable `/api/media/<id>` URL is preserved.**

This is Option A from the scoping discussion (asset = real document), chosen
over Option B (lightweight record + ref) because B would force us to
_reimplement_ trash, audit, access, and where-used per-media — the exact
machinery the document engine already provides and that the project's "one
governed operation path" thesis wants everything to share.

### 3.1 The asset model (one entity, image as specialization)

A built-in collection (default name `asset`, configurable) whose documents are:

```ts
interface AssetDoc {
  // identity + bytes
  id: string
  kind: 'image' | 'video' | 'audio' | 'doc' | 'file'
  blobKey: string // key into the MediaAdapter (bytes live there)
  filename: string
  mime: string
  sizeBytes: number
  // descriptive metadata (was the media row)
  alt?: string
  caption?: string
  credit?: string
  description?: string
  tags?: string[]
  // image-only specialization
  width?: number
  height?: number
  focalPoint?: { x: number; y: number } // NEW — enables art-directed crops
}
```

- Defined through the normal `defineCollection` machinery but flagged
  system-managed (hidden from "New document", not freely schema-edited).
- Lives in the `documents` table → inherits revisions, soft-delete/trash,
  audit, access rules, query/search, and the review queue automatically.
- `kind === 'image'` carries width/height/focalPoint and is eligible for the
  existing sharp transforms; other kinds skip transforms and serve bytes
  directly. **One collection, behavior keyed on `kind`** (matches the
  non-image support shipped in wave 1).

### 3.2 Referencing assets

- **New field type `asset`** (single or `many`) — a specialization of `relation`
  targeting the asset collection. Stores the asset id. Optionally narrow by
  `kinds: ['image']` for an image-only picker.
- **Where-used** becomes structural and correct via `findReferences('asset', id)`
  — replacing `findDocumentsContaining`. Delete-protection and the "N documents
  use this" UI reuse the document reference path.
- **`/api/media/<id>` is preserved.** After migration, `<id>` is the asset id
  (== old media id), so existing stored URLs and the serving/transform endpoint
  keep working unchanged. The endpoint resolves id → asset doc → `blobKey` →
  adapter, instead of id → media row → key.

### 3.3 What we get "for free" by reusing the document engine

| Capability                                                 | Source                      |
| ---------------------------------------------------------- | --------------------------- |
| Revision history of alt/caption/crop edits + restore       | document revisions          |
| Trash + restore of an asset                                | soft-delete (wave 1)        |
| Audit trail of who changed an asset                        | audit log                   |
| Per-collection / per-field access on assets                | collection access rules     |
| Optional review gate on asset edits                        | review queue                |
| Query/search/filter the library (facets, sort, pagination) | `queryDocuments` + FTS      |
| Correct, access-aware where-used                           | `findReferences` (verified) |

## 4. Byte ↔ metadata lifecycle

Two stores remain (adapter for bytes, document for metadata) but the metadata
write becomes a **transactional document commit** instead of a bare `putMedia`:

- **Upload**: `put(blobKey, bytes)` → `createDocument('asset', …)`. If the doc
  commit fails, delete the just-written blob. (Strictly better than today, where
  the metadata write was non-transactional.)
- **Delete**: trash the asset doc (bytes retained) → on **purge**, delete the
  blob. Mirrors the comments-on-purge rule from wave 2.
- **Orphan sweep** _(shipped, phase 3)_: a built-in cron handler
  (`asset:orphan-sweep`, injected by the dispatcher) runs `sweepAssetOrphans()`,
  which reconciles adapter keys with no asset doc (live/trashed/pending) and
  deletes those older than a configurable grace period (default 24h), plus blobs
  a purged doc left behind after a crash. Opt-in via
  `defineCms({ assets: { orphanSweep: { enabled: true } } })`; idempotent, capped
  per run, and logs every deletion. Trashed assets keep their bytes (restore).

## 5. Migration

1. **Data migration** (new SQLite migration + Postgres): for each `media` row,
   insert an `asset` document (`collection='asset'`, `id=media.id`,
   `doc={ kind, blobKey: key, filename, mime, sizeBytes, width, height, alt,
   caption, credit, description, tags }`). Bytes untouched. Keep the `media`
   table readable during a dual-read transition, then drop it in a later major.
2. **`image` field compatibility**: `image` fields keep storing/serving the
   `/api/media/<id>` string and keep working (the id resolves to an asset doc).
   Introduce the `asset` field type for new schemas. Provide an opt-in codemod
   to convert `image` → `asset` relations when an app is ready. `image` becomes
   a documented alias of `asset` (kind-narrowed to image) and is deprecated, not
   removed, for 1.0.
3. **Ops**: today's `uploadImage` / `listUploadedMedia` / `updateUploadedMedia`
   / `deleteUploadedMedia` / `getMediaUsage` become thin wrappers over the asset
   collection's document ops (create/list/update/delete + `findReferences`), so
   the MCP/WebMCP/agent tool surface and the typed client stay stable.

## 6. Decisions needed (product calls)

1. **Review gate on asset edits? → RESOLVED: yes, govern assets like content.**
   Asset creates/edits/deletes run through the normal write path, so a user
   without publish rights stages to `/review`. **UX implication**: an author's
   freshly uploaded image is a _pending_ asset doc, so `/api/media/<id>` must
   resolve the pending overlay _for that authenticated user_ (exactly how draft
   document preview already works via `readDocumentWithPending`) — the uploader
   sees their image in their draft immediately; everyone else sees it after
   approval. Bytes are written on upload; if the asset is **rejected**, the
   reject path (or orphan sweep) deletes the blob.
2. **Collection name + visibility.** Default `asset`? Hidden from the normal
   collection list / "New document", surfaced as the "Media library" view.
3. **Deprecate `image` or keep it indefinitely? → RESOLVED: neither — remove the
   split before 1.0.** Unreleased, so no codemod and no deprecation window. Fold
   `image` into `asset` (or drop it) as a hard change, and remove the `media`
   dual-read, before release.
4. **Per-collection media permissions?** The doc engine enables "can upload to
   posts but not pages"-style rules. Ship global (as today) and _allow_
   per-collection later, or design it in now?
5. **Focal point in 1.0? → RESOLVED + shipped (phase 3).** The model carries
   `focalPoint`; the sharp pipeline now honors it. When a transform supplies both
   `w` and `h` with an aspect ratio differing from the source, the image is
   cropped to cover the box centered on the focal point (center when absent),
   then resized. `focalCropWindow()` computes the crop; the normalized focal
   point is part of the transform cache key and the `ETag`.

## 7. Phased implementation

1. **Asset collection + `asset` field type** behind the existing document
   engine; `/api/media/<id>` resolves via asset docs; `findReferences` for
   where-used. Keep `image` working.
2. **Migration + dual-read**; ops rewritten as wrappers; admin "Media library"
   becomes a view over the asset collection (search/filter/sort free).
3. **Blob generalization polish**: per-kind UI (video/audio/doc previews),
   orphan sweep job, optional focal point + art-directed transforms.
4. **Fold `image` into `asset` and drop the `media` dual-read** _(shipped)_ —
   hard change, no codemod (unreleased). Chosen approach: **keep `image` as a
   distinct field type**, now formally the _URL-valued specialization of an image
   asset_ (it stores the portable `/api/media/<id>` string, which resolves to a
   kind-narrowed `asset` document), rather than removing it. Removing `image`
   entirely was rejected as _less_ clean: it is load-bearing in the SEO
   collection, the `image` block type, markdown/`src` embeds, and every UI
   package, none of which store an asset id. The real transitional scaffolding —
   reading the `media` table as a serving/listing fallback — **is removed**:
   `findRecord`/`listMediaItems`/`updateMediaItem` read only the asset collection
   (a loose blob with no row is adopted as a published asset document on first
   serve). The `media` table and the `media`→`asset` data migration (SQLite v14 /
   Postgres v6) are **retained** so no data is lost; dropping the table is a later
   pre-release step.

## 8. Risks / non-goals

- **FTS5 on assets**: assets join the document FTS index (map filename/alt/tags
  → title/body). Minor overhead; acceptable. Non-goal to build a separate media
  index.
- **URL portability**: unchanged — `blobKey` stays adapter-agnostic
  (`<id>.<ext>`); switching adapters never rewrites document content.
- **Not** adding real-time co-editing, external-embed (YouTube) assets, or a
  hosted DAM — out of scope, consistent with the product's stated non-goals.
- **Back-compat**: the `media` table and `/api/media/<id>` must keep working
  through the transition; dropping `media` is a later-major change.
