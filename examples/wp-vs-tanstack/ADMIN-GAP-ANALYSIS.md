# Admin feature gaps — wp-admin vs TanStack CMS (Pass 2)

Pass 1 asked whether TanStack CMS can reproduce a fixed WordPress _design_ in
userland (it can). Pass 2 asks the authoring question: walk the **admin** of both
builds of Summit Home Services and answer two things.

1. What does the TanStack CMS admin **not** have that `wp-admin` does?
2. For each gap, does it belong in the **core** library (`packages/*`) or in a
   separate **WordPress-compatibility library** shipped as a plugin?

Method: a live, read-only click-through of both admins running side by side —
WordPress 7.1.4 + Astra + Contact Form 7 at `:8080/wp-admin`, and the TanStack
admin at `:3020/cms/content`. WordPress was not modified. The TanStack findings
are cross-checked against the source under `packages/*`.

> Scope note: "missing" is judged against this specific WordPress install (Astra +
> CF7, no Flamingo, no SEO plugin). A stock WordPress is the baseline; plugin-only
> features (Yoast SEO, ACF, WooCommerce) are out of scope.

---

## 1. The two admins are shaped differently

Before the matrix, the one structural difference that colors everything else: the
**editing model**.

- **WordPress / Gutenberg** is a WYSIWYG canvas. You edit the page as it looks,
  block by block, with a document-settings sidebar (status, schedule, permalink,
  featured image, discussion). Chrome, menus, and theme live in separate admin
  sections (Appearance, Customize, Widgets).
- **TanStack CMS** is a structured **field form + block list**. A document is typed
  fields (Title, Slug) plus an ordered list of typed blocks (Hero, StatBar, …),
  each block a small form of its own. Markdown fields get a split live-preview. The
  right rail carries assignee, comments, scheduled publish/unpublish, and revisions.
  Layout and theme are code (`theme.tokens`, renderers), not an admin screen.

Neither is strictly richer; they optimize for different things. Gutenberg optimizes
for _see-what-you-get_ page building. TanStack optimizes for a _typed content model_
that the same blocks render on the site, plus governance (review queue), AI/MCP, and
per-field access. That trade shows up all through the matrix below.

## 2. Feature matrix

Status legend: **EXISTS** (shipped admin screen) · **PARTIAL** (present but thinner
than WP, or config-only) · **UI-GAP** (the engine exists in core, no stock screen
surfaces it) · **MISSING** (no engine, no screen).

| wp-admin capability                                        | TanStack CMS             | Backing / note                                                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard / landing (At a Glance, Activity, Site Health)   | **UI-GAP**               | Bare `/cms` 404s; no landing. Counts/activity data exist (revisions, events).                                                                                                                |
| Posts/Pages list (search, filter, sort, bulk, columns)     | **EXISTS**               | `/cms/content`; status tabs, search, configurable Columns, per-collection sections.                                                                                                          |
| Content editor                                             | **EXISTS**               | `/cms/edit/$collection/$id`; field form + block list, 19 field widgets.                                                                                                                      |
| Scheduling (publish date)                                  | **EXISTS** (ahead)       | Inline `publishAt` **and** `unpublishAt` in the sidebar.                                                                                                                                     |
| Revisions / restore                                        | **EXISTS** (ahead)       | Revisions panel with restore; WP revisions are per-post only.                                                                                                                                |
| Draft + review/approval workflow                           | **EXISTS** (ahead)       | Review queue; WP has no native approval step.                                                                                                                                                |
| Categories / Tags (hierarchical, usage counts)             | **PARTIAL**              | Relation/select fields; no term manager with counts (`schema.ts`).                                                                                                                           |
| Media Library (grid, upload, bulk, alt text)               | **UI-GAP**               | Core has an `asset` collection + media adapters + inline picker (`assets.ts`), but no dedicated gallery/manager screen. This example configures no assets, so there's no media route at all. |
| Comments — public + moderation (spam/approve/trash)        | **MISSING**              | Core comments are **editorial** (on documents, for reviewers), not public. No spam queue (`ops.ts add_comment`).                                                                             |
| Menus / navigation builder (drag-order, locations)         | **MISSING**              | No menu primitive or editor; nav is hardcoded in `siteNav` (userland config).                                                                                                                |
| Appearance → Customize (logo, colors, fonts, live preview) | **MISSING**              | Theme is code (`theme.tokens`, `theme.fontLinks`); no branding screen.                                                                                                                       |
| Widgets                                                    | **N/A**                  | Block model; no widget areas.                                                                                                                                                                |
| Plugins — install/activate UI                              | **PARTIAL (by design)**  | Plugins are code (`plugins: [...]`), no marketplace/installer UI.                                                                                                                            |
| Users — list, add, roles                                   | **PARTIAL**              | Settings maps identity→role and issues API keys; DB-user CRUD exists in core but isn't surfaced here.                                                                                        |
| Roles & permissions                                        | **EXISTS** (ahead)       | 4 roles + custom + collection + **field-level** access (`lib/access.ts`).                                                                                                                    |
| API keys for agents/integrations                           | **EXISTS** (ahead)       | Per-key role + collection scope (Settings); WP has nothing equivalent.                                                                                                                       |
| Tools → Import / Export                                    | **PARTIAL**              | CLI `tanstack-cms import/export` + `@tanstack/cms-migrate-wp` engine; no admin screen.                                                                                                       |
| Tools → Site Health / diagnostics                          | **MISSING**              | No diagnostics panel.                                                                                                                                                                        |
| Settings — General/Reading/Permalinks/Discussion           | **PARTIAL**              | Site config is code; Settings screen covers keys/access/activity only.                                                                                                                       |
| Permalinks / slugs / redirects                             | **EXISTS** (ahead)       | `slug` fields, locators, `redirectsCollection`; a Redirects collection ships here.                                                                                                           |
| SEO (title/description/OG/JSON-LD)                         | **EXISTS** (ahead)       | Built in: `seoField`, `cmsHead`, `cmsJsonLd` (`lib/seo.ts`); stock WP needs a plugin.                                                                                                        |
| Contact form builder                                       | **MISSING** (UI)         | No form designer; forms are a public route writing to a collection.                                                                                                                          |
| Contact form **entries** inbox                             | **PARTIAL (ahead here)** | This example stores leads in a **Contact Inquiries** collection; the WP install stores **nothing** (CF7 needs Flamingo). No dedicated inbox screen, but entries are browsable.               |
| AI authoring agent                                         | **EXISTS** (ahead)       | `/cms/agent` + MCP/WebMCP (hidden here, AI not configured); WP has none.                                                                                                                     |
| Activity / audit log                                       | **EXISTS**               | Settings activity log + review audit trail.                                                                                                                                                  |
| User profile / preferences                                 | **MISSING**              | Only a theme toggle; no profile screen.                                                                                                                                                      |

## 3. Where TanStack already leads

So the gaps read in context: the TanStack admin **ships several things stock
WordPress doesn't** — an approval/review queue with a full audit trail, revisions
with one-click restore in the editor sidebar, inline scheduled publish **and**
unpublish, collection- and field-level permissions, per-integration API keys, an
AI agent over MCP, built-in SEO and redirects, and share-preview tokens. The lead
form here even stores submissions (the CF7 install discards them). The gaps are
real, but they're gaps in a tool that is ahead on governance, structured content,
and automation.

## 4. The gaps, grouped

### A. UI gaps — the engine exists, the stock admin doesn't surface it

1. **Dashboard / landing.** `/cms` should greet you, not 404.
2. **Media Library browser.** The `asset` collection and media adapters exist;
   there's no grid-style browse/manage screen with upload and bulk actions.
3. **Bulk operations UI.** ✅ Already shipped. `BulkBar` in the content list
   (`content-list.tsx`) wires row selection to `bulkDocuments`
   (publish / unpublish / delete / restore / purge, permission-gated, with
   confirm dialogs and per-id results). Listed here originally as a gap; a closer
   code read confirms it is present in core. Not part of the build.
4. **Site-settings screen.** A place to edit site title/tagline/timezone-style
   config instead of code (optional — many teams are happy leaving this in code).

### B. Genuinely absent — no engine primitive today

5. **Menus / navigation as editable data.** No menu collection, ordering
   primitive, or editor. Nav is hardcoded per app.
6. **Public comments + moderation.** Editorial comments only; no public comments,
   spam filtering, or approve/trash queue.
7. **Taxonomy manager.** Tags via relation/select fields work, but there's no
   hierarchical term manager with usage counts.
8. **Theme / branding editor.** Customizer-style control of logo, colors, fonts.
9. **Site Health / diagnostics.** Adapter connectivity, pending migrations, env.
10. **User profile / preferences screen.**

### C. WordPress-flavored compatibility — only relevant when coming _from_ WP

11. **WP import wizard** (admin UI over the existing migrate engine).
12. **CF7/Flamingo-style form builder + entries inbox.**
13. **Shortcode / Gutenberg-block ingestion** (migrate fidelity).
14. **Old-WP-URL permalink redirects** (preserve `/?p=123`, dated slugs).
15. **WP comment import** (map WP comments into a comments feature).

## 5. Recommendation — core vs a WP-compat library

**The headline finding:** the plugin system already exposes every hook a
WordPress-compatibility library would need, so almost none of the WP-shaped work
requires touching core. A plugin (`packages/core/src/config.ts`) can contribute:

- `collections` — new content types (form submissions, comments, imported terms)
- `adminNav` + `adminRoutes` — new admin screens mounted under `/cms`
- `blockTypes` + `fieldTypes` — new blocks and field widgets
- `ops` — new operations across HTTP + MCP + Start functions (`ops.ts`)
- `eventHandlers` — durable post-commit handlers (`events.ts`)

This is not theoretical: **`@tanstack/cms-connect-atproto`** and
**`@tanstack/cms-migrate-wp`** already ship as plugins using exactly these seams,
and custom admin screens are built from the public `@tanstack/cms-ui-react/tools`.

So the split is: **core gets the universal admin screens whose engine already
exists; a WP-compat library gets the WordPress-shaped features.**

| #   | Gap                             | Where                              | Why / how                                                                                                                          |
| --- | ------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Dashboard / landing             | **CORE**                           | Universal; add an index route in `cms-ui-react` over existing counts/events.                                                       |
| 2   | Media Library browser           | **CORE**                           | `asset` collection already backs it (`assets.ts`); needs a gallery screen.                                                         |
| 3   | Bulk-ops UI                     | **CORE — ✅ already shipped**      | `BulkBar` already wires row selection to `bulkDocuments` (publish/unpublish/delete/restore/purge) in the content list.             |
| 4   | Site-settings screen            | **CORE (optional)**                | A `siteSettings` singleton helper + screen; low priority.                                                                          |
| 5   | Menus / navigation              | **CORE helper + lib UI**           | Ship a `navigationCollection()` authoring helper (like `redirectsCollection`); WP menu-location mapping lives in the lib.          |
| 6   | Public comments + moderation    | **LIBRARY**                        | Not universal (headless/marketing sites skip it). Plugin: comments collection + moderation `adminRoutes` + spam hook.              |
| 7   | Taxonomy manager                | **LIBRARY** (core helper optional) | Build on relation collections; counts/hierarchy UI as a plugin screen.                                                             |
| 8   | Theme / branding editor         | **CORE (optional)**                | A theme singleton + screen writing `theme.tokens`; or leave in code.                                                               |
| 9   | Site Health / diagnostics       | **CORE (optional)**                | Reads adapter/env state; low priority.                                                                                             |
| 10  | Profile / preferences           | **CORE**                           | Small screen over the existing session/auth contract.                                                                              |
| 11  | WP import wizard                | **LIBRARY**                        | Add `adminNav` + `adminRoutes` over `cms-migrate-wp`.                                                                              |
| 12  | Form builder + entries inbox    | **LIBRARY**                        | Plugin: form-def collection + submissions collection + inbox `adminRoute` + spam `op`. The `forms-lead-capture` skill is the seed. |
| 13  | Shortcode / Gutenberg ingestion | **LIBRARY**                        | Part of `cms-migrate-wp` (shortcode→block, block-delimiter parse).                                                                 |
| 14  | Old-WP-URL redirects            | **LIBRARY**                        | Generate into the core `redirectsCollection` from WP permalink structure on import.                                                |
| 15  | WP comment import               | **LIBRARY**                        | Maps into the comments plugin (#6).                                                                                                |

The core list is short on purpose: it's only the _universal_ screens (dashboard,
media, bulk-ops, profile) where the data layer is already built and the stock admin
simply doesn't draw the screen yet. Everything WordPress-specific stays a plugin.

## 6. Sketch: `@tanstack/cms-compat-wp`

One companion package (or a growth of `cms-migrate-wp`) that a team adds when they
are moving off WordPress or want WP-like authoring. It would bundle, as a single
plugin:

- An **import wizard** screen over the WXR/REST engine, with media re-hosting and
  WP-permalink → `redirectsCollection` generation.
- A **forms** feature: a form-definition collection, a submissions collection, an
  **entries inbox** screen, and a spam-scoring `op` + `eventHandler` for notify.
- A **comments** feature: public comments collection + a moderation screen
  (approve / spam / trash) matching the WP comment model.
- A **taxonomy manager** screen over relation-backed category/tag collections,
  with usage counts and hierarchy.

None of it needs a core change — it registers through `collections`, `adminNav`,
`adminRoutes`, `ops`, and `eventHandlers`, the same seams `cms-connect-atproto`
already uses.

## Takeaway

The TanStack admin is missing a few **universal** screens whose engines already
exist (dashboard, media library, bulk-ops) — those are worth adding to core. The
rest of the wp-admin surface that TanStack lacks is **WordPress-shaped** (menus-as-
WP-menus, public comments, CF7 entries, taxonomy counts, importer), and the plugin
system is already expressive enough to deliver all of it as a companion library
without modifying `packages/*`. The platform's extension design is the finding:
WP-compatibility is a plugin problem, not a core problem.

---

_Method: live read-only walkthrough of both admins (WordPress 7.1.4 + Astra + CF7 at
`:8080`, TanStack CMS at `:3020`), cross-checked against `packages/*`. WordPress was
not modified. See [`COMPARISON.md`](./COMPARISON.md) for Pass 1 (design parity)._
