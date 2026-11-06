# CMS starter architecture — implementation

**Status:** Accepted set, ready to implement. The class list, build-scope rule, naming rule, seam register, starter catalog and selection flowchart in this document are decisions already made (2026-10-31 – 2026-11-01), not proposals to re-open. Items that are still open are collected in one place: [Open decisions](#open-decisions).

**Audience:** The people building TanStack CMS and its example apps — maintainers first, then Austin Montoya, Jeff and Alem Tuzlak as they come onto the CMS work, and any agent working in the repo.

**What this document is for:**

- It is the single implementation reference for the starter-app set: what to build, how much of it, in what order, and how each piece is tested.
- It contains everything required for the documentation and README updates that go with the set: which files to create or change, and the templates to use (see [Documentation and README updates](#documentation-and-readme-updates)).
- It contains a draft skill for selecting the appropriate starter (see [Draft skill: selecting a starter](#draft-skill-selecting-a-starter)).

**Companion material:** The completeness audit this is based on was built as the page "CMS Application Classes — Completeness Audit" (product research read 2026-10-31). The PRM's own product specification is the separate CRM example spec v2 (2026-10-29); this document covers PRM only as banner app #10 and does not restate that spec.

---

## Decisions already locked

Do not re-litigate these while implementing. Changing one requires an explicit decision, recorded the same way these were.

1. **The set is 14 rows: 12 application classes + 2 modes.** Headless / API-only (#1) and Admin-only CMS (#2) are modes — ways an app is consumed or run — not market classes. Modes are applied on top of a class pick, never instead of one.
2. **Every row ships as an example starter app** in the repo: a real, runnable starting point a developer or an agent starts a project of that class from.
3. **Build scope for a starter is "enough app to show the architecture for that type of app, but no more."** A starter is done when its seam acceptance tests pass and a fresh project can be started from it without untangling demo scaffolding — not when it feels like a product.
4. **Two classes also have banner apps: PRM (#10) and Data (#12).** A banner app is a full, completely deployable product. Banner status is additional depth, granted only by an explicit decision that names the app. It is never reached by a starter growing.
5. **Neither banner app is its class's starter.** PRM and Data will both end up too big to be good starters. Each class has a separate, smaller starter with the same architecture combination: **Contact Cards** for #10 and **Runtime Tables** for #12 (both names provisional until the starters are built).
6. **Naming rule: a name refers to exactly one app.** "PRM" names the #10 banner app only. "Data" names the #12 banner app only. Class names describe a type; starter names name an instance; banner names are reserved.
7. **tanstack.com is not a class.** Porting tanstack.com to the CMS is the flagship dogfood instance of #3, Existing app adds CMS later. See [Class #3](#3-existing-app-adds-cms-later--the-wedge).
8. **The canned admin is built on the Headless UI Primitives, not beside them** (seam S1). This is the headline architectural rule of the whole set.
9. **Starters are catalogued in a machine-readable catalog in the repo, written for agents first** (`starters/catalog.json`). See [The starter catalog](#the-starter-catalog).
10. **Starter selection follows the decision flowchart** — questions ordered by how hard the answer is to retrofit — not a spreadsheet scan. See [Selection flowchart](#selection-flowchart).
11. **Inside a banner app, scope is tagged by provenance:** `ARCHITECTURE` (proves the CMS, names its seam) or `PRODUCT` (this app only, not a CMS requirement). See [Banner-scope caution](#banner-scope-caution-tag-what-is-architecture-and-what-is-product).

---

## Why the original seven were not complete

The starting list had seven rows: headless API, CMS pure admin site, personal static blog, documentation site, WordPress SMB site, personal app / bespoke editing (the PRM), and the AI-customizable "Data" app.

Audited against how eleven incumbents segment this market (WordPress, Payload, Strapi, Directus, Sanity, Contentful, Ghost, KeystoneJS, PocketBase, Airtable, Claris FileMaker), the seven failed in specific ways:

- Two of the seven (headless API, pure admin) are not classes at all — they are delivery modes.
- The list mixes three levels: modes, sites, and apps.
- E-commerce and multi-tenancy were missing entirely.
- "WordPress SMB site" was hiding four distinct classes: themed marketing site (#4), editorial publication (#6), e-commerce (#8), and directory / listings (#13), with membership / course (#14) partly inside it as well.
- The product's own wedge — an existing app adding a CMS later — had no row of its own.
- The personal bespoke row (#6 in the original) was explicitly single-user; its team variant had no row.

### How classes were judged

Vendor solution, template and starter pages are evidence of what vendors think buyers search for — not proof of architectural distinctness. Every candidate therefore also had to pass an independent test:

> A class survives only if it stresses a capability the other rows do not — data model, rendering, auth/roles, tenancy, payments, workflow, search, or generated UI.

Anything failing that test is labelled a **skin**, a **feature**, or a **mode** instead. The full considered-and-rejected list is in [Considered and rejected](#considered-and-rejected).

Confidence is high for the top gaps — e-commerce, existing-app, multi-tenant, and editorial-vs-blog are each backed by primary vendor templates or docs from two or more vendors. Confidence is medium for directory (#13) and membership / course / community (#14) as separate rows; both are strong in the WordPress ecosystem and thin in headless vendor pages, so both are flagged borderline wherever they appear. Evidence caveats are in [Evidence and sources](#evidence-and-sources).

### The gaps, ranked

1. **The wedge itself was missing** — existing app adds CMS later (new #3). Payload documents exactly this as a named install path, including on TanStack Start.
2. **E-commerce** (new #8) — present in every vendor's segmentation, and the only common class with money movement, persisted carts, and customer (not staff) accounts.
3. **Editorial publishing, split from the personal blog** (new #6) — Ghost is a whole company built on the difference: member auth, email delivery, editorial workflow.
4. **Multi-tenant / agency fleet** (new #9) — the natural channel bridging the developer and SMB audiences, and the hardest isolation problem.
5. **The #5 bundle problem** — "WordPress SMB site" was doing the work of four rows; any test written against it would pass a brochure site and fail a store.
6. **Team ops, split from personal bespoke** (new #11) — multi-user RBAC, concurrency and approvals were previously reachable only via the generated app.
7. **Directory / listings** (new #13) — lower confidence; possibly a WordPress-ecosystem artefact. Included, flagged, built last and cheapest.

---

## The 14 rows at a glance

Modes first, then classes. Starter ids are the catalog ids and directory names under `starters/`; they are stable and are never renumbered when classes reorder.

| #   | Row                                                   | Kind  | Starter id                            | Audience             |
| --- | ----------------------------------------------------- | ----- | ------------------------------------- | -------------------- |
| 1   | Headless / API-only backend                           | Mode  | `headless-api` (proposed id)          | Developer            |
| 2   | Admin-only CMS — no frontend                          | Mode  | `admin-only` (proposed id)            | Both                 |
| 3   | Existing app adds CMS later                           | Class | `existing-app` (proposed id)          | Developer            |
| 4   | Themed marketing / SMB site                           | Class | `themed-smb-site` (proposed id)       | SMB / non-dev        |
| 5   | Personal blog & portfolio                             | Class | `personal-blog` (proposed id)         | Both · creator       |
| 6   | Editorial publication                                 | Class | `editorial-publication` (proposed id) | Both                 |
| 7   | Documentation / knowledge base / help centre          | Class | `documentation-kb` (proposed id)      | Both · dev-led       |
| 8   | E-commerce / storefront & catalog                     | Class | `ecommerce-storefront` (proposed id)  | Both                 |
| 9   | Multi-site / multi-tenant / agency fleet              | Class | `multi-tenant-fleet` (proposed id)    | Developer / agency   |
| 10  | Bespoke domain app on the CMS database                | Class | `contact-cards`                       | Developer            |
| 11  | Team internal / ops app                               | Class | `team-ops` (proposed id)              | Both                 |
| 12  | Generated app — user/AI-defined schema, forms & views | Class | `runtime-tables`                      | SMB / non-dev · both |
| 13  | Directory / listings / marketplace                    | Class | `directory-listings` (proposed id)    | Both                 |
| 14  | Gated membership, course & community                  | Class | `membership-course` (proposed id)     | Both                 |

Only two starter ids are settled — `contact-cards` (#10) and `runtime-tables` (#12) — because they carry the naming rule. The other twelve ids above are proposed in this document for ratification when the catalog is created; once published in `catalog.json`, an id does not change.

Banner apps, for reference:

| Banner app | Class                  | Its starter (separate build)      |
| ---------- | ---------------------- | --------------------------------- |
| PRM        | #10 Bespoke domain app | Contact Cards (`contact-cards`)   |
| Data       | #12 Generated app      | Runtime Tables (`runtime-tables`) |

Banner candidates, not decisions: tanstack.com (a real production deployment in practice, belonging to #3 regardless of label) and the WordPress-style SMB site (#4; promotion is a go-to-market decision, not an architecture one).

### Where the original seven went

| Original                                   | Disposition                                                                          | Now                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------ | -------------------- |
| 1. Headless API                            | Kept, relabelled as a mode                                                           | #1                   |
| 2. CMS pure admin site                     | Kept, relabelled as a mode                                                           | #2                   |
| 3. Personal static blog                    | Broadened; its scaled-up sibling split out                                           | #5, #6               |
| 4. Documentation site                      | Kept, broadened to knowledge base / help centre                                      | #7                   |
| 5. WordPress SMB site                      | Was doing the work of four rows                                                      | #4, #6, #8, #13, #14 |
| 6. Personal app, bespoke editing (the PRM) | Renamed; its team variant split out                                                  | #10, #11             |
| 7. AI-customizable "Data" app              | Kept; class renamed to Generated app — "Data" is now reserved for the #12 banner app | #12                  |
| — (no row)                                 | Implicit in old #1/#6 at most; both get rows                                         | #3, #9               |

---

## The 14 rows in detail

Each row gives: a one-line example, why it is architecturally distinct, the starter's cut (what is in, and where it stops), and its representative status today. The cut is the implementation contract for that starter — building past it needs a decision, not momentum.

### 1. Headless / API-only backend — mode

- **Example:** One content store feeding web + iOS + Android + an AI agent via API/MCP.
- **Why distinct:** No rendering at all. API versioning, token/row auth, cache invalidation and omnichannel reuse dominate. With no UI, the contract is the whole product.
- **Starter cut:** One schema, three transports (REST, typed client, MCP), token auth. Stops when the S5 contract suite passes against it — no admin, no rendering, no sample frontends.
- **Status:** Partial. A `data-sqlite` example exists (a flagged rename candidate — see [Naming rule](#the-naming-rule-a-name-refers-to-exactly-one-app)); HTTP + MCP handlers exist. S5's contract suite is runnable here first.
- **Evidence:** Strapi mobile/omnichannel use cases (index); Contentful content hub — "publish anywhere" (index).

### 2. Admin-only CMS — no frontend — mode

- **Example:** An ops team manages all data solely in the canned admin; nothing public exists.
- **Why distinct:** The generated UI must be complete — search, filter, bulk edit, relations — because no custom frontend can paper over its gaps.
- **Starter cut:** The canned admin over a representative schema: search, filter, bulk edit, relations. Stops at generated-UI completeness — no custom screens, no ops-product polish.
- **Status:** Yes. Current `/content`, `/review`, `/agent`. The S1 dogfood baseline.
- **Evidence:** Directus Data Studio positioning; PocketBase admin dashboard for internal tools (index).

### 3. Existing app adds CMS later — the wedge

- **Example:** A TanStack SaaS app adds a blog, help articles and marketing pages, reusing its DB and login.
- **Why distinct:** Integration, not greenfield: schema extension in a live DB, shared auth/session, migration coexistence, admin embedded without taking over routing. This is the product's stated wedge — the CMS moves into the app; the inverse of a CMS that colonizes the app it is installed into.
- **Starter cut:** A small existing Start app that gains a blog and help section on its own DB and session, per the S7 checklist. The tanstack.com port is the full-scale proof of this same cut, run separately as real dogfooding — it does not enlarge the starter.
- **Named instance — tanstack.com:** Porting tanstack.com belongs here, not in a row of its own. The site already exists: the work is extending its live schema/DB, reusing its existing auth/session and routing, and migrating content in place rather than rebuilding greenfield. Its content borrows stresses from documentation (#7), marketing pages (#4), and merch/commerce (#8), but the organising problem is #3. That makes it the flagship dogfood test for this class. The port sub-seam — content import/migration, URL and redirect preservation, and cutover — belongs to S7.
- **Status:** Partial. The tanstack.com port is the designated test (S7 checklist) — not yet run. Nothing else proves non-colonization.
- **Evidence:** Payload docs name "Adding to an existing app" as an install path — including a TanStack Start admin install (verified live); Directus's positioning is wrapping any existing SQL database (index).

### 4. Themed marketing / SMB site

- **Example:** A plumber, nonprofit or consultancy site from a theme: pages, services, contact form, local SEO.
- **Why distinct:** No-code page building, themes, live preview, SEO/redirects/sitemaps and form intake — with no member state and no transactions. This is the WordPress-style customer: the canned admin is the product, and the customer should never need to know the Headless UI Primitives underneath exist.
- **Starter cut:** One theme, brochure pages, a contact form, preview and SEO basics — the canned-admin acceptance test. Stops before page-builder depth, plugins, or a theme ecosystem.
- **Status:** No representative — and it is the canned-admin acceptance test (S1, S6). Highest-value starter build on this list: one theme is enough to prove the seam.
- **Evidence:** WordPress.com business sites (verified live); Payload Website template (index); Sanity marketing templates (index).

### 5. Personal blog & portfolio

- **Example:** A solo writer's static blog plus project portfolio.
- **Why distinct:** Single author, read-mostly, static/SSG rendering, RSS and taxonomy, near-zero ops — the cheapest possible publishing.
- **Starter cut:** Already exists (`examples/blog`): single author, SSG, RSS. Held at this size — no growth toward #6; membership and email belong to that row.
- **Status:** Yes. `examples/blog`.
- **Evidence:** WordPress.com personal blogs and portfolios (verified live); Payload and Sanity both bundle blog + portfolio in a single template (index).

### 6. Editorial publication — news/magazine, newsletter, paid membership

- **Example:** A multi-author magazine, or a Ghost-style paid newsletter.
- **Why distinct:** Editorial workflow (draft → review → schedule), paywall gating, member auth ≠ staff auth, bulk email delivery, subscription billing, large-archive search. A single-author static blog shares almost none of this architecture beyond "posts."
- **Starter cut:** A handful of authors, draft → review → schedule, one paid tier, one email issue actually sent. Proves member ≠ staff and the editorial pipeline; no offers or analytics suite.
- **Status:** No representative. No member-auth or email-delivery representative; S4's member≠staff test is currently unrun.
- **Evidence:** Ghost is built on exactly this one archetype — website + web & email newsletters + free/paid memberships (verified live); WordPress.com online publications and newsletters (verified live); Payload Website template's publication workflow (index).

### 7. Documentation / knowledge base / help centre

- **Example:** Versioned product docs plus a public support KB — with a gated intranet variant.
- **Why distinct:** Docs versioned to product releases, hierarchical nav, search-first reading, code content. Versioning here is not ordinary revisions.
- **Starter cut:** Two product versions of one small doc set, hierarchical nav and search across versions. No authoring niceties beyond what versioning itself forces.
- **Status:** No representative; versioned-schema stress (S2) untested.
- **Evidence:** Contentful support portals & knowledge bases (index); Sanity documentation templates (index); Keystone docs portals (secondary roundups only — weak).

### 8. E-commerce / storefront & catalog

- **Example:** An SMB WooCommerce-style store — or a headless catalog with an external checkout.
- **Why distinct:** Products/variants/multi-currency prices, carts persisted in the DB, orders and transactions, a payment adapter, customer accounts, inventory signals. It is the only common class with money movement — nothing else on the list exercises payments at all.
- **Open choice (must be decided by this build, not deferred by it):** native commerce (Payload's model: Stripe, but not shipping/tax/subscriptions natively) vs. content-only commerce (Sanity/Strapi's model: catalog + Shopify/Medusa checkout). See [Open decisions](#open-decisions).
- **Starter cut:** Catalog, variants, a persisted cart, one checkout path. No shipping, tax or subscription depth in the starter.
- **Status:** No representative. The tanstack.com merch corner stresses catalog + external checkout only — it does not settle the native-vs-external commerce fork.
- **Evidence:** Payload Ecommerce docs — products/variants/carts/orders/Stripe plugin + template (verified live); Sanity for eCommerce (verified live); WordPress.com ecommerce via WooCommerce (verified live).

### 9. Multi-site / multi-tenant / agency fleet

- **Example:** An agency or franchise runs 50 client or location sites from one instance.
- **Why distinct:** Tenant isolation enforced at query level, per-tenant domains, themes, users and globals, super-admin vs. tenant-admin, provisioning new sites from a template. The original list was entirely single-site — and this is the natural channel bridging the two audiences: agencies building many SMB sites.
- **Starter cut:** Two tenants on one instance, provisioning of a third from a template, and the S8 cross-tenant leak suite. Proves isolation; no fleet admin console.
- **Status:** No representative; S8 is entirely hypothetical until two tenants share one instance.
- **Evidence:** WordPress Multisite (super- vs. site-admin) (index); Payload's official multi-tenant plugin — single deployment, per-collection tenant scoping (index).

### 10. Bespoke domain app on the CMS database — banner: PRM; starter: Contact Cards

- **Example:** A personal relationship manager with a relationship-graph view no canned admin could generate.
- **Why distinct:** The custom UI is the product; the CMS supplies data, auth and headless-UI primitives, plus domain-specific editors and visualizations.
- **Names — starter vs. banner:** The starter is **Contact Cards** (provisional; catalog id `contact-cards`) — a simple app with PRM's same combination of architecture. The banner app is **PRM** — a separate, larger build on the same class. "PRM" names the banner only; using it for the starter would make one name refer to two apps, and PRM will end up too big to be a good starter in any case — cloning it means inheriting its product surface before you start.
- **Starter cut:** See [Contact Cards in full](#contact-cards-in-full-prms-architecture-starter-size).
- **Banner:** PRM — the full personal relationship manager: enrichment, cards / timelines / graph views, real contacts, deployable standalone. PRM is a reference to read for patterns, not a starting point to clone. Its product behaviour (deep-snoop enrichment as the default for a manual add, the read-only ask-the-CRM chat, hosted MCP, review staging with no auto-apply) is specified in the CRM example spec v2.
- **Status:** Spec · building. Banner: PRM spec v2 exists, building now. Starter: Contact Cards is not built yet, and it is the starter-scale acceptance instance. The class is the headless-primitives acceptance test (S1, S3, S5) at both scales, and its Review-only use of the canned admin is the sharpest S1 probe available.
- **Evidence:** Directus Simple CRM and Agency OS client portal — built (not generated) apps on a CMS backend (verified live).

### 11. Team internal / ops app

- **Example:** A staff-only inventory + job-tracking + approvals app for a 20-person firm.
- **Why distinct:** Multi-user from day one: concurrency, field-level RBAC, approval workflow, audit — and zero public surface: no public rendering, SEO or anonymous traffic at all. The original #6 was explicitly personal; this team variant was previously reachable only via the generated app.
- **Starter cut:** One team's workflow: field-level RBAC, one approval chain, an audit trail, no public surface at all. Stops before it becomes a general internal-tools platform.
- **Status:** No representative. Reachable today only via the generated app (#12) — no built representative for field-level RBAC (S4).
- **Evidence:** Claris FileMaker inventory / job-tracking / service-order templates (verified live); Airtable project/inventory/ops templates (index); PocketBase internal tools (index).

### 12. Generated app — user/AI-defined schema, forms & views — banner: Data; starter: Runtime Tables

- **Example:** An owner describes a CRM in plain language; AI generates the tables, forms, and kanban/calendar views.
- **Why distinct:** Runtime schema mutation by non-developers: no code, no migrations, metadata-driven generated UI, formulas/views, and agent writes needing staging/review — the hardest safety problem on the list. The pattern predates AI (FileMaker/Airtable templates); the AI-generation framing is currently vendor marketing, the runtime-schema stress is the durable part.
- **Names — starter vs. banner:** The starter is **Runtime Tables** (provisional; catalog id `runtime-tables`). The banner app is **Data** — a separate, larger build on the same class. "Data" names the banner only.
- **Starter cut:** Schema defined in plain language at runtime, generated forms and views, schema changes themselves through review, over a real small dataset; the S2/S3 runtime-schema acceptance instance.
- **Banner:** Data — the full AI-customization flagship, a separate larger build on the same class.
- **Status:** Concept only. The TanStack Base direction; no representative yet for either build. Runtime-schema propagation (S2) and reviewed schema changes (S3) are its tests — but banner status means the bar is a usable app, not just passing tests.
- **Evidence:** Airtable templates + AI app-builder positioning (index); Claris ready-to-use templates (verified live); Directus Simple CRM as a canned instance of the pattern (verified live).

### 13. Directory / listings / marketplace — borderline

- **Example:** A local business directory or job board where strangers submit listings.
- **Why distinct:** Untrusted front-end submissions with moderation and claim flows, faceted + geo search as the primary UI, listing lifecycle (expiry, paid featuring), two-sided accounts.
- **Starter cut:** Stranger submissions, moderation and claim flow, faceted + geo search as the homepage. The smallest cut in the set — a borderline class, built last and cheapest.
- **Status:** No representative; also the weakest-evidenced class — build last, or fold its submission/moderation stress into #10's tests.
- **Evidence — flagged:** Strong in the WordPress directory-plugin ecosystem (Directorist/HivePress: directories, job boards, real estate, classifieds, marketplaces) (index); Sanity directory/job-board templates are community-contributed (weak). It may be a WordPress-ecosystem artefact rather than a universal class — included, but flagged.

### 14. Gated membership, course & community — borderline

- **Example:** A paid course site with drip lessons, progress, certificates and a member forum.
- **Why distinct:** Per-member state: enrolment, progress, drip unlock, quizzes/certificates — a progress state machine. Community adds UGC, profiles and moderation. Editorial membership (#6) is a binary access tier where progress is irrelevant; this is a different machine.
- **Starter cut:** One course: enrolment, drip unlock, per-member progress, one quiz/certificate. Proves the progress state machine; community and forum depth are out of the starter.
- **Status:** No representative; its progress state machine has no home in any current example.
- **Evidence:** WordPress.com course/education sites (Sensei LMS) (verified live); WordPress LMS comparisons explicitly separating course-first, membership-first, cohort and community-led shapes (index).

---

## Build scope

### The default: example starter app (all 14 rows)

Enough app to show the architecture for that type of app — and to run the seam acceptance tests in [the seam register](#the-seam-register) against it — and no more. But a starter has a second job an internal proof never had: it is meant to be started from. Someone picking it up — human or agent — clones it and builds their real project of that class on it, so it has to run cleanly from a fresh checkout, not merely demonstrate a seam in a demo.

**In:**

- The smallest end-to-end slice that exercises the class's distinctive stress — its stress columns in [the matrix](#the-capability-matrix) — at seed scale: one or two collections, the happy path plus the failure path the seam cares about.
- Just enough UI to operate the slice end to end, so the architecture is visible, not implied — and a README-grade statement of what the starter assumes and where its cut line is.

**Done when:** its stress-cell tests pass and a fresh project can be started from it without untangling demo scaffolding. Not when it feels like a product.

**Out:**

- Edge cases and bulk operations beyond the stress test; polish, onboarding and empty-state care beyond the minimum; production hardening, real users, real data.
- Depth borrowed from a neighbouring class. A blog starter that grows membership is quietly rebuilding #6 — that is how the classes re-merge and the set stops testing anything.

### Additional depth: banner app (2 of 14 rows today)

A real product, not a proof: PRM (#10) and the Data app (#12) are named banner apps. Neither is its class's example starter. Each banner has a separate, smaller starter carrying the same architecture combination in miniature — Contact Cards for #10, Runtime Tables for #12. On top of the starter cut, a banner carries:

- The same architecture combination as its class's starter, plus complete workflows, real auth and data paths, import and failure states, and deployment as a standalone app someone can actually run.
- Sustained dogfooding — a banner app that nobody uses has failed its purpose even if it deploys.

**Cost rule:** banner apps are budgeted as products. Their depth does not raise the bar for the other twelve starters — if it did, the set would collapse into two apps and twelve stubs.

Banner apps are the public evidence that the architecture survives contact with a complete app, not just a slice of one — read them for patterns, do not clone them as a starting point.

### The promotion rule

A row becomes a banner app only by an explicit decision that names it — the way PRM and Data are named here. An example starter that keeps growing "because it's nearly a product anyway" is scope creep, and it is how a 14-row test set turns into 14 half-products that prove nothing. Conversely, a banner app never shrinks back to starter-only: once real users depend on it, its cuts are product decisions, not scope decisions.

"Perhaps other banner apps" is otherwise left deliberately unfilled. The current candidates — tanstack.com and the #4 SMB site — stay candidates until a decision names one of them.

### Banner-scope caution: tag what is architecture and what is product

A banner app does two jobs at once: it stands for its class and it is a real product. Its product scope will keep growing past the architecture — that is what products do — so inside PRM and Data, every part beyond the starter cut is labelled as one or the other:

- **ARCHITECTURE** — proves the CMS (names the seam / stress cell)
- **PRODUCT** — this app only, not a CMS requirement

The tags live where an agent will actually read them: in the app's own notes and in its catalog entry, as `scopeProvenance` (see [The starter catalog](#the-starter-catalog)). This is not bookkeeping for its own sake. Without it, PRM's product needs will read as CMS requirements for every bespoke app — its enrichment pipeline becomes something #11 supposedly needs, the Data app's product surface becomes the spec for generated apps generally — and the set starts over-optimizing the CMS for one class, which is exactly the failure this whole exercise exists to prevent.

Implementation requirement: every major area of PRM and Data carries a `scopeProvenance` tag in its catalog reference entry, and a matching note in the app itself. A banner feature with no tag is treated as unclassified scope and does not merge until it is tagged.

### The naming rule: a name refers to exactly one app

Banner-app names are reserved: an example starter may not carry the name of a banner app, because an agent (or a person) reading the name cannot tell which app is meant — and "start from Data" would silently mean two different starting points. Where a starter and a banner were sharing a name, the starter is renamed; the banner keeps its name.

- **"Data" names the #12 banner app only.** The #12 example starter is **Runtime Tables** (provisional until the starter is actually built), catalog id `runtime-tables`, at `starters/runtime-tables/`. The class keeps its descriptive name: Generated app — user/AI-defined schema, forms & views. It is the class that was called "Data" in the original seven; that name has moved, deliberately, to the banner alone.
- **"PRM" names the #10 banner app only.** This is a correction, not a footnote. Earlier analysis treated PRM as not a collision, on the grounds that its starter and its banner were the same app at two depths. That no longer holds: PRM will end up too big to be a good starter — anyone cloning it as a starting point inherits its whole product surface and has to untangle product from architecture before writing a line of their own. So #10 follows exactly the #12 pattern. Its starter is **Contact Cards** (provisional until built), catalog id `contact-cards`, at `starters/contact-cards/`. The class keeps its descriptive name: Bespoke domain app on the CMS database. "Start from PRM" is never allowed to mean the starter, for the same reason "start from Data" isn't.
- **tanstack.com is not a starter name either:** it is a named production instance of #3, and the #3 example starter stays generic — the instance borrows the class, not the other way round.

**Flagged rename candidates:** repo examples carrying the `data-` prefix — `data-markdown`, `data-sqlite`, `data-ecommerce` — read as relatives of the Data app. They are flagged for renaming so that "Data" refers to exactly one thing in the repo, in the catalog, and in the docs. Suggested directions from the audit discussion: content-based names (for example, a markdown-content name for `data-markdown`, a sqlite-storefront name for the storefront example) — final names are chosen when each rename is done, and each rename updates the catalog, the starter's README, and any docs link in the same change.

### Contact Cards in full: PRM's architecture, starter size

The decision, plainly: PRM is the banner app for #10, and it is not the starter. It will keep growing as a product — enrichment, real contacts, graph and event views — and every bit of that growth makes it a worse thing to clone. So #10 gets the same treatment #12 already had: a simple, separate starter app that carries the same combination of architecture and stops there.

**The combination Contact Cards must keep — all of it, or it proves nothing:**

1. A domain schema (people + relationships) defined in code on the CMS database.
2. A bespoke domain UI — one card view, one timeline — built only from the Headless UI Primitives, because the primitives are the product for this class.
3. The canned admin present for Review only and nothing else.
4. The agent surface split the #10 way — staged `/agent` writes that a human approves in Review, plus a read-only `/ask` chat.
5. Per-agent MCP actors reaching the same data through the same operations and governance as every other transport.
6. Faceted search by what-people-do as a first-class view, not an admin filter.

**Scope in:** people + relationships schema (seed data only — a handful of fictional people is enough to run the S1/S3/S5 acceptance tests); one person-card view and one timeline view, both built only from the Headless UI Primitives; staged `/agent` writes; `/ask` read chat; Review as the only canned-admin surface; faceted search by what-people-do.

**Deliberately left to PRM:** the enrichment / snoop pipeline, the relationship-graph view, event views, importing or holding real contact data, and any workflow beyond add-a-person, record-a-relationship, ask, and review-a-staged-change. If a piece of PRM product depth creeps into Contact Cards, the starter has failed at its one job — being the small, clean starting point PRM no longer is.

A different-domain miniature (a garden tracker was discussed: plants ↔ beds ↔ care events ↔ seasons, with a spatial bed-map view in place of the card/timeline pair) was considered and not chosen. Contact Cards keeps PRM's own domain at starter scale, which makes the starter-to-banner comparison direct. The domain is interchangeable in principle; the six-part combination above is not.

---

## The capability matrix

14 classes × 11 capabilities. Read a row to see what a class demands; read a column to see which classes will break if that capability is weak.

Legend: **●** Core — has to work well · **◐** Light / optional · **—** Absent — must not be forced.

| #   | Class                           | Schema & Data | API / MCP / Client | Canned Admin | Headless UI Primitives | Rendering | Media | Search | Auth & Actors | Governance | Agent / AI | Bespoke / Generated |
| --- | ------------------------------- | ------------- | ------------------ | ------------ | ---------------------- | --------- | ----- | ------ | ------------- | ---------- | ---------- | ------------------- |
| 1   | Headless / API-only (mode)      | ●             | ●                  | —            | —                      | —         | ◐     | ◐      | ●             | ◐          | ◐          | ◐                   |
| 2   | Admin-only CMS (mode)           | ●             | ◐                  | ●            | ●                      | —         | ●     | ●      | ●             | ●          | ●          | —                   |
| 3   | Existing app adds CMS           | ●             | ●                  | ◐            | ●                      | ◐         | ◐     | ◐      | ●             | ●          | ◐          | ●                   |
| 4   | Themed marketing / SMB          | ●             | ◐                  | ●            | ●                      | ●         | ●     | ◐      | ◐             | ●          | ◐          | —                   |
| 5   | Personal blog & portfolio       | ◐             | ◐                  | ●            | ◐                      | ●         | ●     | ◐      | ◐             | ◐          | ◐          | —                   |
| 6   | Editorial publication           | ●             | ◐                  | ●            | ●                      | ●         | ●     | ●      | ●             | ●          | ◐          | ◐                   |
| 7   | Documentation / KB              | ●             | ◐                  | ●            | ◐                      | ●         | ◐     | ●      | ◐             | ●          | ◐          | ◐                   |
| 8   | E-commerce / storefront         | ●             | ●                  | ●            | ●                      | ●         | ●     | ●      | ●             | ◐          | ◐          | ●                   |
| 9   | Multi-tenant fleet              | ●             | ●                  | ●            | ●                      | ●         | ●     | ●      | ●             | ●          | ◐          | ●                   |
| 10  | Bespoke domain app              | ●             | ●                  | ◐            | ●                      | ◐         | ◐     | ●      | ●             | ●          | ●          | ●                   |
| 11  | Team internal / ops app         | ●             | ●                  | ●            | ●                      | —         | ◐     | ●      | ●             | ●          | ◐          | ●                   |
| 12  | Generated app (runtime schema)  | ●             | ●                  | ◐            | ●                      | ◐         | ◐     | ●      | ●             | ●          | ●          | ●                   |
| 13  | Directory / listings            | ●             | ●                  | ◐            | ●                      | ●         | ●     | ●      | ●             | ●          | ◐          | ●                   |
| 14  | Membership / course / community | ●             | ◐                  | ●            | ●                      | ●         | ●     | ◐      | ●             | ◐          | ◐          | ●                   |

**Count check — corrected against the cells.** Auth & Actors is ● in **11 of 14** rows (an earlier draft said 12; the cells count to 11) and is the stress cell in 7 of them. No row is ● everywhere: **#9 comes closest, core in 10 of 11 capabilities**, with #8 and #13 next at 9 — which makes #9 the best single early integration test. If a future edit changes a cell, these counts must be recounted from the cells, not trusted from the prose.

---

## Seam analysis

The classes say what must work. The seams say where it breaks.

A **seam** is a boundary where two parts of the system meet — and where a shortcut on one side silently breaks the other. A seam without a representative app is a hypothesis: the acceptance tests below can only actually be run where a representative exists.

### The headline seam

> **The Canned Admin must be built on the Headless UI Primitives, not beside them.** If a bespoke app needs a form primitive the canned admin doesn't use — or the canned admin uses a primitive a bespoke app can't get — the seam is wrong.

The four layers, and who each one is the product for:

- **Canned Admin** — the product for #2 and #4 (`/content`, `/review`, `/agent`). A consumer of the primitives, never a privileged client. WordPress-style customers (#4) live entirely here and should never need to know the layers below exist.
- **Headless UI Primitives** — the product for #10 and #12: field editors, relation pickers, list/filter views, review diff UI, generated forms. Everything the admin renders must be composable from these — by the admin, by PRM-class apps (#10), and by the AI generator (#12) alike.
- **Headless API / MCP / Client** — one contract, three transports. REST/client calls and MCP tools are the same operations with the same validation, auth and governance. No transport gets a private write path.
- **Schema & Data** — the source of truth. One collection definition generates the table, the API shape, the MCP tools, the admin form, and the search index entry. Nothing downstream redefines it by hand.

The two acceptance instances bracket the stack: the WordPress SMB site (#4) proves the top layer works with the primitives invisible; #10 proves the primitives work with the admin (almost) absent — it uses the canned admin for Review only, and builds everything else bespoke from the same primitives. That proof exists at two scales: Contact Cards proves the combination in miniature, and the PRM banner app proves it at full product scale.

### The seam register

Eight boundaries, ranked by blast radius: how many of the 14 classes break, and how late you find out, if the seam is wrong. Each seam names the classes that stress it hardest — those classes are its acceptance tests, not illustrations.

#### S1. Canned Admin ↔ Headless UI Primitives — the dogfood seam · CRITICAL

- **The seam:** The canned admin may only use public UI-tool primitives. No private components, no admin-only field editors, no escape hatch that a bespoke app cannot also import.
- **Stressed hardest by:** #2 Admin-only · #4 SMB site · #10 PRM class · #12 Generated app
- **How it fails:** The admin team ships a relation picker or review-diff view as an internal component "just for now." #10 then cannot build its Review screen from the primitives, #12 cannot generate the same form, and the primitives quietly become a second-class API that rots — discovered only when the first bespoke app is already committed.
- **Acceptance test:** The Contact Cards starter's Review surface and its bespoke card view — and, at banner scale, the PRM Review screen — are built importing only the public primitives entry point (`@tanstack/cms-ui-react/primitives`); the canned admin's dependency list contains no UI primitive that package doesn't export. If either needs a new primitive, it lands in the primitives first and the admin adopts it second.

#### S2. Schema ↔ everything downstream — one definition, five surfaces · CRITICAL

- **The seam:** A collection is defined once. That definition generates the DB shape, API/MCP surface, admin form, validation, and search indexing. Downstream surfaces configure presentation; they never redefine fields, types, or relations.
- **Stressed hardest by:** #3 Existing app · #7 Docs (versioned schema) · #12 Generated app (runtime schema)
- **How it fails:** Each surface keeps a partial copy of the shape — a Zod schema here, a form config there, an MCP tool signature somewhere else. They drift one field at a time until an agent writes data the admin can't display and search can't find. #12 makes drift fatal: its schema changes at runtime, so any hand-synced copy is stale by construction.
- **Acceptance test:** Add one field to one collection, change nothing else: it appears in the API, as an MCP tool parameter, in the canned admin form, and in search results. Then do the same through #12's runtime schema path and confirm the identical propagation.

#### S3. Every write passes through one door — the collection's document state strategy · CRITICAL

- **The seam:** Human edits, agent writes, imports, front-end submissions (#13), scheduled publishes and generated schema changes (#12) all enter through the same door: the collection's [document state strategy](../docs/architecture/terminology.md#document-state-strategy). The strategy decides how much governance happens inside the door — stage for review, run an approval chain, or commit at once — and core applies its decision, attributes it to an actor and audits it. Nothing writes around the door. "Trusted" callers do not skip it; trust changes what the strategy decides, not whether it is asked. Approval is policy, not mechanism.
- **What changed:** this seam used to read "every write enters the same staging/review path", with the PRM's promise "everything staged, nothing auto-applied". The code was already looser than that: publishers commit their own saves, and `review.autoApprove` applies staged writes at once. The restatement is looser on purpose, and it matches what is enforced: one door, mandatory attribution and audit, and the review queue wherever the strategy asks for it. The default strategy still stages every author and agent write for review (Draft → Pending Review → Approved → Published). The PRM states its flow explicitly as "owner direct, agent review".
- **Stressed hardest by:** #10 PRM class · #11 Team ops · #12 Generated app · #13 Directory
- **How it fails:** MCP gets a direct-write shortcut because "the agent is ours," or the import script writes tables directly. Those writes never reach the strategy, so the review UI shows a partial history, revisions disagree with the data, and the audit trail can't say who changed what. Whatever the strategy promises, such as the PRM's "agent writes wait for review", becomes unauditable.
- **Acceptance test:** Attempt the same write four ways — admin UI, client API, MCP tool, bulk import. Each reaches the collection's strategy as an action and gets the decision that strategy defines for that actor, with actor attribution and an audit entry. Under the default strategy, an author's or agent's write is an equivalent staged change that no reader sees before approval. Under the PRM's `ownerDirectAgentReview`, the owner's save commits and the agent's stages.

#### S4. Actors are not one "user" — staff, member, customer, tenant, agent · HIGH

- **The seam:** Auth is modelled as actor types with different sessions and rights, not one user table with role flags. Staff run the CMS; members (#6, #14), customers (#8) and listing submitters (#13) are members of the site, not of the CMS; agents act as named, per-agent actors (#10) whose writes are attributable and revocable.
- **Stressed hardest by:** #6 Editorial · #8 E-commerce · #9 Multi-tenant · #14 Course
- **How it fails:** A paying member's session is a low-privilege staff session, so every new staff capability must remember to exclude members — a leak waiting for a default. Or the agent writes "as the owner," making its changes indistinguishable from the human's in review and audit.
- **Acceptance test:** The actor matrix: for each actor type × each surface (admin, API, MCP, public site), access is explicitly allowed or denied in one table — and a member token, a customer token, and an agent token each fail closed against the canned admin while succeeding at exactly their own surfaces.

#### S5. API = MCP = Client — one headless contract, three transports · HIGH

- **The seam:** REST, the typed client, and MCP tools are generated views of the same operations — same validation, same actor checks, same governance (S3), same error shapes. A capability available on one transport is available, identically governed, on the others.
- **Stressed hardest by:** #1 Headless mode · #10 PRM class · #3 Existing app
- **How it fails:** The MCP layer is hand-written "for now" and lags the API by a version: agents see different fields than the app does, validate differently, and — worst case — enforce different permissions. #1 exists precisely to catch this: with no UI at all, the contract is the product.
- **Acceptance test:** One contract test suite runs unchanged against all three transports, including its negative cases (validation failures, permission denials, staged-write behaviour).

#### S6. Rendering is three things — themed public, app shell, generated views · HIGH

- **The seam:** Public themed rendering (#4 themes, #6 publications, #7 versioned docs nav), bespoke app shells (#10 timelines, #11 ops screens), and generated views (#12 kanban/calendar from metadata) share the data layer only — fetching, caching, actor context. They do not share a component model, and none may impose its model on the others.
- **Stressed hardest by:** #4 SMB site · #7 Docs · #10 PRM class · #12 Generated app
- **How it fails:** The theme/block system built for #4 becomes "the renderer," and the PRM-class graph view and #12's generated kanban are forced through page-builder abstractions — possible, miserable, and the reason bespoke builders quietly route around the CMS entirely.
- **Acceptance test:** Build one screen of each kind against the same collection — a themed page, a bespoke timeline, a generated list view. Each uses the shared data hooks; none imports another kind's components.

#### S7. The non-colonizing boundary — CMS inside a host app · HIGH

- **The seam:** Inside a host app (#3), the CMS extends the existing schema/DB, reuses the host's auth/session, and mounts its admin inside the host's routing. It owns none of the three. The port sub-seam adds: content import/migration, URL and redirect preservation, and cutover — moving an existing site (tanstack.com) is coexistence plus migration, and the migration half belongs to this seam, not to a new class.
- **Stressed hardest by:** #3 Existing app — tanstack.com
- **How it fails:** Installation requires adopting the CMS's auth, moving routes under its shell, or running a parallel database with sync. Each requirement is individually reasonable and collectively the "colonize your app" model the wedge exists to invert — the class fails even if every feature works.
- **Acceptance test:** The tanstack.com port checklist: existing routes resolve unchanged, existing sessions stay logged in, the host's migrations and the CMS's coexist in one DB, old URLs redirect, and removing the CMS leaves a working site.

#### S8. Tenancy lives below the API — isolation at the query layer · MEDIUM · SEVERE IF WRONG

- **The seam:** For #9, tenant scoping is enforced where data is read and written — every query carries its tenant — never by filtering in the UI or trusting a client-supplied tenant id. Media and search indexes are partitioned by the same rule. Super-admin is an explicit, audited cross-tenant actor (S4), not the absence of scoping.
- **Stressed hardest by:** #9 Multi-tenant fleet
- **How it fails:** One unscoped query — a search endpoint, a media listing, an agent's MCP call — leaks across tenants. Because #9 is the agency channel, the leak is between customers, and it retroactively poisons every class running on the fleet.
- **Acceptance test:** A cross-tenant test suite: for every read/write surface including search, media and MCP, tenant A's actor cannot read, guess, or enumerate tenant B's content — with the UI removed from the loop entirely.

#### Considered as seams, demoted to capabilities

Two candidate seams were considered and demoted: Media and Search are each ● in most rows, but no row breaks a boundary through them — they are shared services behind S2 (schema generates the index entry; media references are data, not copies), with one exception already captured: tenant partitioning of both is part of S8, and geo/faceted search being the primary UI of #13 is a rendering concern under S6. If a real DAM ever enters scope, that decision reopens this call.

---

## Three column decisions, and the three agent contracts

The original v0 sheet ended with three open questions. With 14 rows of evidence, all three are answered, and each answer is already baked into the matrix above.

1. **Auth / Actors is its own column — yes, decided.** Buried in Governance it was invisible; as a column it is ● in 11 of 14 rows and the stress cell in 7. Governance keeps review, revisions, roles and workflow; Actors owns who is acting (S4).
2. **Rendering is not one thing — decided.** Themed public rendering, bespoke app shells, and generated views share fetching/caching/actor context and nothing else (S6). #10 and #12 are the counterexamples that break the single-renderer assumption.
3. **Agent splits into three contracts — yes, decided.** They differ in the only ways that matter at a seam: writes vs. no writes, deterministic vs. token-costing, and who can invoke them.

| Contract               | Behaviour                                                                                                                                                                                                                                                                                                                             | Seam obligations                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read chat — `/ask`     | Read-only. Cited answers over the data; "not in the data" is a first-class answer. Costs tokens; its judgment is the point.                                                                                                                                                                                                           | Runs as a read-scoped actor (S4); can never stage or apply a write; citations resolve through the same API contract as any client (S5).                                                                                                                                                  |
| Write agent — `/agent` | Proposes, never applies. Enrichment, drafting, snoop-and-stage work (the PRM pattern). Costs tokens; output is a staged change set.                                                                                                                                                                                                   | Every output enters Governance (S3) attributed to its per-agent actor; approval is a human act in `/review`, rendered with the headless review UI (S1).                                                                                                                                  |
| Events & Snippets      | Deterministic. The dashboard injects events into the pod stream on timers, triggers, webhooks; stored Code Mode programs (Snippets) re-run saved logic with no LLM rewrite and no token cost per run. Preferred over a message wherever the outcome is mechanical — a message is reserved for when the agent's judgment is the point. | Snippet results that write still pass S3; approvals compose at the `chat()` level, outside the isolate, via ordinary approval-gated tools. Code Mode rejects `needsApproval` tools inside an isolate; the approval layer composes with Code Mode at the tool level, it is not inside it. |

---

## Representative status — all 14

Read the status against the scope rule: for the twelve starter-only rows, "representative" means the example starter app. For the two banner classes it means two separately named builds each — Contact Cards + PRM for #10, Runtime Tables + Data for #12.

| #                      | Status          | Note                                                                        |
| ---------------------- | --------------- | --------------------------------------------------------------------------- |
| 1 Headless             | Partial         | `data-sqlite` example (flagged rename candidate); HTTP + MCP handlers exist |
| 2 Admin-only           | Yes             | Current `/content`, `/review`, `/agent`                                     |
| 3 Existing app         | Partial         | tanstack.com port is the designated test — not yet run                      |
| 4 Themed SMB           | No              | The canned-admin acceptance test; highest-value starter to build            |
| 5 Blog & portfolio     | Yes             | `examples/blog`                                                             |
| 6 Editorial            | No              | Member-auth and email-delivery unrepresented; S4 member≠staff test unrun    |
| 7 Documentation / KB   | No              | Versioned-schema stress (S2) untested                                       |
| 8 E-commerce           | No              | Merch corner of tanstack.com does not settle the commerce fork              |
| 9 Multi-tenant         | No              | S8 entirely hypothetical until two tenants share one instance               |
| 10 Bespoke (PRM)       | Spec · building | PRM spec v2 exists, building now; Contact Cards starter not built yet       |
| 11 Team ops            | No              | Reachable today only via #12; no field-level RBAC representative            |
| 12 Generated (Data)    | Concept only    | No representative for starter or banner                                     |
| 13 Directory           | No              | Weakest-evidenced class; build last                                         |
| 14 Membership / course | No              | Progress state machine has no home in any current example                   |

## Lock order — which seams to settle first

For the sessions ahead (Austin, Jeff, Alem): seams are cheap to fix on a sheet and expensive to fix under three people's code. This is the order that keeps the representatives honest.

1. **S1 + S2 before any more admin surface is built.** Every new admin screen built on a private primitive, and every hand-synced schema copy, is rework with interest. The PRM (building now) is the forcing function — let it pull primitives into the public entry point rather than working around their absence.
2. **S3 + S5 as one contract-test suite, run against #1 first.** The headless mode is the cheapest place to prove "same write, same governance, every transport" — no UI to hide behind. Once green there, #10 inherits it instead of re-litigating it.
3. **S7 via the tanstack.com port, before promising the wedge.** #3 is the stated differentiation and currently only partial. The port checklist is the proof; until it passes, "adds to your existing app" is a claim, not a feature.
4. **S4 actor model before #6, #8 or #9 get representatives.** Member, customer and tenant actors are all greenfield today — the one moment when splitting them costs nothing. Retrofitting actor types under a live publication or store is the expensive version of this same decision.
5. **S6 + S8 stay as recorded decisions until their classes are scheduled.** Rendering's three kinds and query-layer tenancy don't need code yet — they need to be not accidentally pre-decided by whatever #4 and the next examples happen to build. The register entries above are the guardrails.
6. **Hold the scope line — starters stop at their cut; banner only where named.** Each representative is built to its cut and stops there. The only full products in the set are PRM and Data, plus any row later promoted by explicit decision. Everything else that "just needs a bit more to be real" is the set quietly turning into fourteen half-products. And as the starters land, their catalog entries land with them — a starter an agent cannot find is a starter that does not exist.

---

## The starter catalog

Starters only help if the right one gets picked. So the repo carries a catalog of the starters themselves: one machine-readable entry per starter, written for agents first and humans second. Given a build request — "add a help centre to our SaaS," "a paid newsletter," "a CRM for my contacts" — an agent reads the catalog and selects the starter deterministically, from stated signals, instead of guessing from directory names or from whichever example it happens to remember.

### Where it lives

- A single file at the repo root of the examples — **`starters/catalog.json`** — with one entry per starter directory under `starters/`. JSON, not prose: the primary reader is a program.
- Each entry's `id` is its directory name, so a selection resolves to a path with no further lookup.
- The catalog ships in the same change as any starter change — an entry that describes last month's starter is worse than no entry.
- A repo check enforces the basics: every starter directory has an entry, every entry's directory exists, and every entry names a real class row and real seam IDs.
- Entry ids obey the naming rule: #10's starter id is `contact-cards` — never `prm`; #12's starter id is `runtime-tables` — never `data`.
- Banner apps may have catalog entries of their own, marked as **reference** — read for patterns, never cloned as a starting point — but they are not starter entries and no selection ever lands on one.
- Modes (#1 headless, #2 admin-only) are entries too, marked as overlays: an agent picks a class starter first, then applies a mode entry on top. The catalog must not present a mode as an alternative to a class.

Why this belongs in the repo, not in a doc: a wiki page describing the starters rots the first time a starter changes and nobody updates the page. The catalog is data, checked alongside the starters it describes, and it is written for the reader who will actually make the pick at 2am with a build request in hand — an agent. Humans get the same benefit for free: the class cards in this document and the catalog are two views of one decision.

### Anatomy of an entry

| Field                    | Type                                       | What it is for                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | string · stable                            | The starter's directory name and permanent handle. Never renumbered when classes reorder — agents and docs link to ids, not row numbers.                                                                                                                                                                                                  |
| `class`                  | row ref + kind                             | Which of the 14 rows this starter serves, and whether it is a class starter or a mode entry.                                                                                                                                                                                                                                              |
| `audience`               | enum: `developer` · `smb-non-dev` · `both` | Who the starter is for — a request's audience is a first-pass filter.                                                                                                                                                                                                                                                                     |
| `useWhen`                | string[] · trigger intents                 | The positive selection signal. Plain-language descriptions of the requests this starter is right for, written the way requests actually arrive, not in CMS vocabulary.                                                                                                                                                                    |
| `doNotUseWhen`           | string[] · exclusions                      | The negative signal, and the disambiguator. The nearest-neighbour traps. Most wrong picks are between adjacent classes, so every entry names its neighbours and the signal that separates them.                                                                                                                                           |
| `demonstrates`           | capability + seam refs                     | Which matrix stress cells and which seams (S1–S8) this starter is the acceptance test for — what the starter proves, and therefore what an agent can safely rely on and must not assume.                                                                                                                                                  |
| `requires`               | string[] · prerequisites                   | What must be true to use it: database, auth/session source, a payment adapter, an email provider, an existing host app. The agent checks fit before committing to a pick.                                                                                                                                                                 |
| `scopeIn` / `scopeOut`   | string[]                                   | The starter's cut: what is included, and what is deliberately absent (the "no more"). Stops an agent from treating an absent feature as a bug to fix or a gap to fill unasked.                                                                                                                                                            |
| `banner` / `bannerDepth` | boolean + string                           | Whether this starter's class also has a banner app, which app that is, and how far the full app goes beyond the starter cut. For both banner classes the banner is a separate build with its own name — an agent starting a new project copies the starter, and does not mistake the banner app's product surface for the starting point. |
| `scopeProvenance`        | tags per major area                        | For entries in a banner class: each major area tagged `architecture` (proves the CMS; names its seam) or `product` (this app only). Starter entries carry architecture scope only; the product tags live on the banner reference entries.                                                                                                 |
| `status` / `path`        | enum + path                                | `exists` · `building` · `spec` · `planned`, plus the repo path. An agent may only start from an entry whose status is `exists`; anything else is a build task, not a starting point, and the agent must say so.                                                                                                                           |

### Worked example entry — Contact Cards (#10)

```json
{
  "id": "contact-cards",
  "class": {
    "row": 10,
    "kind": "class",
    "name": "Bespoke domain app on the CMS database"
  },
  "audience": "developer",
  "useWhen": [
    "a personal/small-team app over relationship or contact data",
    "the custom UI is the product; the CMS supplies data, auth and UI primitives",
    "other agents need MCP access to the same data",
    "a starting point for a bespoke domain app — this starter, not the PRM banner app"
  ],
  "doNotUseWhen": [
    "a whole team with field-level permissions and approvals — that is #11, team internal / ops",
    "the schema itself must be definable at runtime by the user — that is #12, generated app (starter: Runtime Tables)",
    "you want the full PRM product itself — PRM is this class's banner app: a reference entry to read for patterns, never a starter to clone"
  ],
  "demonstrates": {
    "stressCells": [
      "API/MCP",
      "UI Primitives",
      "Search",
      "Governance",
      "Agent"
    ],
    "seams": ["S1", "S3", "S5"]
  },
  "requires": ["database", "per-agent MCP actors", "a search provider"],
  "scopeIn": [
    "people + relationships schema (seed data only)",
    "one person-card view + one timeline view, built only from the Headless UI Primitives",
    "staged /agent writes",
    "/ask read chat",
    "Review as the only canned-admin surface",
    "faceted search by what-people-do"
  ],
  "scopeOut": [
    "public rendering",
    "member/customer accounts",
    "multi-tenant isolation",
    "enrichment / snoop pipeline, relationship-graph and event views, real contact data — all PRM banner product, not starter scope"
  ],
  "banner": true,
  "bannerApp": "prm",
  "bannerDepth": "Separate banner app — PRM: the full deployable product (enrichment pipeline, cards / timelines / graph views, real contact data). Reference only; do not clone it as a starting point — PRM is too big to be a good starter, which is why this entry exists.",
  "scopeProvenance": {
    "review-surface": "architecture (S1)",
    "agent-staging": "architecture (S3)",
    "card-and-timeline-views": "architecture (S1/S6)",
    "enrichment-pipeline": "product — PRM banner only, absent from this starter"
  },
  "status": "planned",
  "path": "starters/contact-cards/"
}
```

### Blank entry template

Every new starter entry starts from this shape. No field is optional; an empty `doNotUseWhen` is the most common cause of wrong picks.

```json
{
  "id": "<directory-name>",
  "class": { "row": 0, "kind": "class | mode", "name": "<class name>" },
  "audience": "developer | smb-non-dev | both",
  "useWhen": [
    "<request, in the requester's own words, this starter is right for>"
  ],
  "doNotUseWhen": ["<nearest neighbour, and the signal that separates it>"],
  "demonstrates": { "stressCells": ["<capability>"], "seams": ["S1"] },
  "requires": ["<prerequisite>"],
  "scopeIn": ["<included, from the class cut list>"],
  "scopeOut": ["<deliberately absent, from the class cut list>"],
  "banner": false,
  "bannerApp": null,
  "bannerDepth": null,
  "scopeProvenance": {},
  "status": "planned | spec | building | exists",
  "path": "starters/<directory-name>/"
}
```

### The selection procedure — how an agent chooses

1. **Extract the signals from the request.** Audience (developer vs. non-developer), the primary job in the requester's own words, the transactional shape (does money move? are there members, customers, tenants?), and whether an app already exists. No catalog field is consulted before the request is stated in these terms.
2. **Match `useWhen` to build the candidate set.** Every entry whose `useWhen` covers the primary job is a candidate. If the request names an existing app, #3 is always in the set — the host-app constraint dominates the content type.
3. **Apply `doNotUseWhen` to disambiguate.** Run each candidate's exclusions against the request and drop what they rule out. The standing neighbour rules: members + email + paywall beats "blog" (#6 over #5); a real team with permissions beats "personal app" (#11 over #10); many sites from one instance pulls in #9; adding to a running app beats greenfield (#3 over the content class).
4. **Check `requires` and `status`.** The survivor must actually fit: its prerequisites are available, and its status is `exists`. A perfect match that is still `spec` or `planned` is reported as "the right starter doesn't exist yet" — never silently swapped for a wrong one that does.
5. **Start from exactly one starter — and record the pick.** The agent clones the chosen starter, applies a mode entry (#1/#2) on top if the request calls for one, and states the pick and the signals that decided it in its first summary of work. The rationale is part of the deliverable, not an internal detail.
6. **If it doesn't resolve to one, don't guess.** Zero candidates, or more than one after exclusions, means the catalog — not the agent — has a gap. The agent surfaces the surviving candidates and the one discriminating question that separates them, and the answer gets written back into the losing entry's `doNotUseWhen` (or the winner's `useWhen`), so the next agent never hits the same ambiguity.

The starters also become the living contract tests: if the factory keeps every starter building and passing its seam tests against the current CMS, then an API change that would over-optimize for one class shows up as a different class's starter breaking. The catalog is the index into that.

---

## Selection flowchart

A spreadsheet shows everything at once, but a selection decision is a path, not a grid. The flowchart is the catalog's selection procedure turned into questions an agent can execute; the catalog entry is just where it lands.

**Ordering principle: ask first what is hardest to retrofit, last what is easiest to change.** An existing host app (#3) outranks the content type; many sites from one instance (#9) outranks everything except the host app; the neighbour traps — blog vs. publication, personal vs. team bespoke, binary paywall vs. per-member progress — are the questions near the leaves, where the wrong picks actually happen.

**Rules of the walk:**

- **First Yes wins as the base starter.** Later Yeses are recorded as patterns to compose in, never silently dropped.
- **Modes are not leaves.** #1 and #2 appear as whole answers only when the request is only a backend or only the canned admin; otherwise they return at the end as an overlay on top of the class pick.
- **You never land on a banner app.** For #10 you land on Contact Cards; for #12 you land on Runtime Tables. "Start from PRM" and "start from Data" are never allowed to mean a starter.
- **If the tree lands nowhere, or in two places, ask — don't guess.** See Stage D.
- **Before starting, check the pick's `requires` and `status`.** A perfect match whose status is not `exists` is a build task, not a starting point, and gets reported that way.

```mermaid
flowchart TD
    Q1{"Q1 · An app or site already exists, and this must live inside it?"}
    Q1 -->|Yes| R3["#3 Existing app adds CMS later — base starter; content type becomes a secondary layer"]
    Q1 -->|No| Q2{"Q2 · One instance runs many separate sites or tenants?"}
    Q2 -->|Yes| R9["#9 Multi-tenant fleet"]
    Q2 -->|No| Q3{"Q3 · Is the deliverable only a backend — API/MCP, no site of its own?"}
    Q3 -->|Yes| R1["#1 Headless / API-only — MODE"]
    Q3 -->|No| Q4{"Q4 · Will all the work happen inside the canned admin?"}
    Q4 -->|Yes| R2["#2 Admin-only CMS — MODE"]
    Q4 -->|No| Q5{"Q5 · Must non-developers or an AI define the schema at runtime?"}
    Q5 -->|Yes| R12["#12 Generated app — starter: Runtime Tables (banner: Data)"]
    Q5 -->|No| Q6{"Q6 · Does it sell things — products, variants, persisted cart, orders, checkout?"}
    Q6 -->|Yes| R8["#8 E-commerce / storefront"]
    Q6 -->|No| Q7{"Q7 · Is the custom UI itself the product?"}
    Q7 -->|Yes| Q8{"Q8 · For a whole team from day one — field-level permissions, approvals, audit, no public surface?"}
    Q8 -->|Yes| R11["#11 Team internal / ops app"]
    Q8 -->|No| R10["#10 Bespoke domain app — starter: Contact Cards (banner: PRM)"]
    Q7 -->|No| Q9{"Q9 · A publication business — several authors, editorial workflow, paid members, email issues?"}
    Q9 -->|Yes| R6["#6 Editorial publication"]
    Q9 -->|No| Q10{"Q10 · Do members carry per-person progress state?"}
    Q10 -->|Yes| R14["#14 Membership / course / community"]
    Q10 -->|No| Q11{"Q11 · Do strangers submit the content, with faceted / location search as the homepage?"}
    Q11 -->|Yes| R13["#13 Directory / listings"]
    Q11 -->|No| Q12{"Q12 · Versioned documentation or help centre, search-first?"}
    Q12 -->|Yes| R7["#7 Documentation / KB"]
    Q12 -->|No| Q13{"Q13 · Mainly one person's writing and work, published statically?"}
    Q13 -->|Yes| R5["#5 Personal blog & portfolio"]
    Q13 -->|No| R4["#4 Themed marketing / SMB site — the default leaf"]
```

### The full chart in text — every question, every leaf

Read top to bottom. Each question either lands on a starter or passes down. This is the same decision as the diagram above, in a form that needs no rendering.

#### Stage A — Constraints that dominate

- **Q1 · Existing app?** Does an app or site already exist, and this has to live inside it — reusing its database, login and routing? Asked first because the catalog makes #3 dominate: if the request names an existing app, #3 is always in the set.
  - **Yes → #3 · Existing app adds CMS later.** The content type (docs, marketing, commerce) becomes a secondary layer on top of this starter — it does not replace it. tanstack.com's port lives here.
  - No — greenfield. Continue.
- **Q2 · Fleet?** Will a single instance run many separate sites or tenants — an agency fleet, franchises, client sites? Separate users, domains and data per site, with isolation that must never leak. One site with many authors is not a fleet.
  - **Yes → #9 · Multi-tenant fleet.** Tenant isolation at the query layer, provisioning from a template. The per-site content type is a later, secondary pick.
  - No — one site or app. Continue.
- **Q3 · Only a backend?** Is the deliverable only a backend — structured data served over API/MCP to other apps, phones or agents, with no site of its own? The pure-mode exit. If any human-facing site or admin product is part of the ask, answer No — #1 returns at the end as an overlay instead.
  - **Yes → #1 · Headless / API-only (mode).** The contract is the whole product: one schema, three transports, token auth. No admin, no rendering.
  - No — there is a site or app. Continue.
- **Q4 · Only the canned admin?** Will all the work happen inside the canned admin — no public frontend and no custom screens at all? The other pure-mode exit. One screen the generated admin cannot produce — a graph, a timeline, an ops board — means answer No.
  - **Yes → #2 · Admin-only CMS (mode).** The generated admin must be complete — search, filter, bulk edit, relations — because nothing can paper over its gaps.
  - No — custom screens or a public surface exist. Continue.

#### Stage B — The shape of the thing

- **Q5 · Runtime schema?** Must non-developers — or an AI — define and change the schema itself at runtime, in plain language, with no code deploy? The discriminator is who changes the schema after launch: a developer editing code is a No, however flexible the app feels.
  - **Yes → #12 · Generated app — starter: Runtime Tables** (provisional name). Generated forms and views, schema changes themselves through review. The banner app is the separate full product named Data.
  - No — schema is defined in code. Continue.
- **Q6 · Money moves?** Does it sell things — products and variants, a cart that persists, orders, and a checkout? Donations and a single paid tier are not a store. Paid access to content is decided later, at Q9/Q10.
  - **Yes → #8 · E-commerce / storefront.** Catalog, variants, persisted cart, one checkout path — and the native-vs-external commerce fork decided by this build, not deferred.
  - No — no catalogue, cart or orders. Continue.
- **Q7 · Custom UI is the product?** Is the custom interface itself the product — domain-specific screens (cards, timelines, graphs, ops boards) rather than published pages? If a theme or the canned admin could produce the screens, it is publishing — answer No and continue to Stage C.
  - Yes → one more question decides which bespoke starter: Q8.
  - No → skip to Stage C (Q9).
- **Q8 · Whole team?** (Only if Q7 was Yes.) Is it for a whole team from day one — field-level permissions, approval chains, an audit trail, and no public surface? The PRM/ops neighbour trap: one person, even with agents helping, is the personal pattern; a team whose who-can-change-what is a requirement is the ops pattern.
  - **Yes → #11 · Team internal / ops app.** One team workflow: field-level RBAC, one approval chain, audit — and zero public surface.
  - **No → #10 · Bespoke domain app — starter: Contact Cards** (provisional name). PRM's architecture combination at starter scale — bespoke card + timeline views from the Headless UI Primitives, staged `/agent` writes, `/ask`, Review as the only canned-admin surface. The banner app is the separate full product named PRM, and PRM's product parts (tagged PRODUCT in its catalog reference entry) are not CMS requirements.

#### Stage C — Publishing shapes (Q7 was No)

- **Q9 · Publication business?** Is it a publication — several authors, an editorial workflow (draft → review → schedule), paid members, and issues sent by email? The blog neighbour trap: a blog with a subscribe button is still a blog. #6 needs the combination — workflow + members + email delivery as the product.
  - **Yes → #6 · Editorial publication.** Member auth ≠ staff auth, paywall gating, bulk email. A handful of authors, one paid tier, one email issue actually sent.
  - No — not an editorial business. Continue.
- **Q10 · Per-member progress?** Do members carry per-person state — enrolment, lesson-by-lesson progress, drip unlocks, quizzes or certificates? Versus #6: a paywall is a binary gate (paid or not). This class is a state machine — the system remembers where each member is.
  - **Yes → #14 · Membership / course / community.** One course: enrolment, drip unlock, per-member progress, one quiz/certificate. Community/forum depth is out of the starter.
  - No — access, if any, is a simple gate. Continue.
- **Q11 · Stranger submissions?** Do strangers submit the content — listings needing moderation or claiming — and is faceted / location search the homepage? Content written by the site's own staff is not a directory, however searchable it is.
  - **Yes → #13 · Directory / listings.** Submissions, moderation and claim flow, faceted + geo search as the primary UI. The smallest cut in the set — a borderline class, built last and cheapest.
  - No — the site's own people publish. Continue.
- **Q12 · Versioned docs?** Is the content documentation or a help centre — versioned alongside product releases, navigated by hierarchy, read search-first? Unversioned help pages ride along with #4 or #5. Versioning tied to releases is what makes this its own class.
  - **Yes → #7 · Documentation / KB.** Two product versions of one small doc set, hierarchical nav, search across versions.
  - No — not versioned documentation. Continue.
- **Q13 · One person's writing?** Is it mainly one person's writing and work — a read-mostly blog or portfolio, published statically? The last split, and the oldest one: solo and static is #5; a business site edited through a theme is #4, even if it has a news page.
  - **Yes → #5 · Personal blog & portfolio.** Single author, SSG, RSS. Held at this size — membership and email belong to #6, not here.
  - **No → #4 · Themed marketing / SMB site — the default leaf.** A themed site a non-developer runs: brochure pages, services, a contact form, preview and SEO — no member state, no transactions. One theme, the canned admin as the product, the primitives invisible underneath. The canned-admin acceptance test.

#### Stage D — After any class pick: the mode overlay, and the unresolved case

- **Overlay — #1 Headless / API-only:** if other apps or agents must also consume this starter's data purely over API/MCP as a first-class surface, apply the headless mode on top of the class pick. It changes the contract obligations (S5 parity), not the starter.
- **Overlay — #2 Admin-only:** if the parts that are just data management will be run entirely from the canned admin rather than custom screens, apply the admin-only mode to those parts — the generated admin then has to be complete for them (S1).
- **Unresolved:** if the walk ends in two places at once, that is a catalog gap, not a coin to flip. The discriminating questions are the ones at the neighbour traps — Q7/Q8 (personal vs. team bespoke), Q9 (blog vs. publication), Q10 (binary paywall vs. progress state), Q1 (host app vs. greenfield). Name the surviving candidates, ask the one question that separates them, and write the answer back into the losing entry's `doNotUseWhen` — the same no-guessing fallback as selection-procedure step 6.

---

## Considered and rejected

Every candidate from the vendor survey, run through the distinctness test. A candidate is a class only if removing it would leave an architecture untested; otherwise it is a skin, a feature, or a mode.

| Candidate                                                  | Verdict                 | Reason                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Marketing / landing / SMB brochure site                    | Class → #4              | Block page-builder, themes, live preview, SEO/redirects/sitemaps, lead forms — no transactions, no member state. Split out of old #5.                                                                                                                                                              |
| Editorial / news / magazine + newsletter + paid membership | Class → #6              | Multi-author workflow, scheduling, paywall gating, member auth ≠ staff auth, email delivery, subscriptions. Split from old #3/#5.                                                                                                                                                                  |
| E-commerce / storefront                                    | Class → #8              | Products/variants/prices, carts, orders, transactions, payment adapter, customer accounts, inventory signals.                                                                                                                                                                                      |
| Multi-site / multi-tenant / agency fleet                   | Class → #9              | Tenant isolation enforced in queries, per-tenant domains/themes/users/globals, super- vs. tenant-admin, template provisioning.                                                                                                                                                                     |
| Existing app adds CMS later                                | Class → #3              | Non-colonization: extend the existing schema/DB, reuse existing auth/session, coexist with app migrations, embed admin in the app shell.                                                                                                                                                           |
| Docs / knowledge base / help centre                        | Class → #7              | Versioned-to-product docs, hierarchy/nav, search-first reading, gated internal variant. Old #4, broadened.                                                                                                                                                                                         |
| Directory / listings / job board / marketplace             | Class → #13, borderline | Untrusted front-end submissions + moderation/claim, faceted + geo search as the primary UI, listing expiry/paid featuring, two-sided accounts.                                                                                                                                                     |
| Membership / course (LMS) / community                      | Class → #14, borderline | Per-member state — enrolment, progress, drip unlock, quizzes/certificates; community adds UGC, profiles, moderation. Distinct from editorial membership, where access is a binary tier and progress is irrelevant.                                                                                 |
| Intranet / internal ops / team CRUD                        | Class → #11             | Staff-only, multi-user concurrency, field-level RBAC, approvals/audit; no public rendering, SEO or anonymous traffic. Split from old #6.                                                                                                                                                           |
| DAM / media-centric app                                    | Not a row               | A real DAM (rights, asset versions, millions of assets) is a separate system a CMS references. Here it is a threshold capability inside other classes, or an integration/out-of-scope decision — not a 15th app shape.                                                                             |
| Multilingual / global marketing                            | Feature                 | Localization is sold as a capability of marketing, commerce and docs — it changes field modelling everywhere and defines no app of its own. It must be designed into the field modelling of #4/#6/#7/#8, but it is not an app.                                                                     |
| Events / conference site                                   | Skin                    | Schedule/speakers/sessions is a relational skin on the marketing site (+ commerce if ticketing).                                                                                                                                                                                                   |
| Portfolio / agency showcase                                | Skin                    | Same single-author, read-mostly, media-forward architecture as the personal blog — vendors bundle blog + portfolio in one template.                                                                                                                                                                |
| Wiki                                                       | Skin                    | Internal wiki = gated docs/KB; public wiki = docs with looser edit roles.                                                                                                                                                                                                                          |
| Form / submission collecting                               | Feature                 | Needed by marketing (leads), directory (submissions) and data apps (intake); shipped by vendors as a plugin/template block, not an app class.                                                                                                                                                      |
| Nonprofit / local-org / school / government site           | Skin                    | Audiences for the same marketing site; donations are a commerce feature, not a new architecture.                                                                                                                                                                                                   |
| Podcast / video site, review / affiliate site              | Skin                    | Media or taxonomy skins on blog/editorial.                                                                                                                                                                                                                                                         |
| Headless API, pure admin                                   | Modes → #1, #2          | They stress real things (API contract/versioning/token auth; generated-UI completeness) but they are how an app is consumed or run, not what app it is. Kept as rows only because the list's purpose is architecture coverage — and labelled as modes so nobody mistakes them for market segments. |
| Landing pages                                              | Not a class             | A page type inside the marketing site (#4).                                                                                                                                                                                                                                                        |
| Search, media library, personalization                     | Features                | Cross-cutting, like localization.                                                                                                                                                                                                                                                                  |
| Intranet (standalone)                                      | Folded in               | Folded into #7 (gated variant) and #11. Vendors' own gated-content examples treat intranet and paywall as access variants, not apps.                                                                                                                                                               |
| Franchise locations                                        | Folded in               | A single location site is a skin of #4; franchise chains are #9.                                                                                                                                                                                                                                   |
| Mobile app backend / MVP SaaS backend                      | Folded in               | It is the headless mode (#1), or an existing-app integration (#3), depending on whether the app already exists.                                                                                                                                                                                    |
| "AI agent as user"                                         | Not a row               | Agent writes via API/MCP with review/staging are a capability already applied across #1, #8 and #12; no vendor segments an "agent app" class yet. Vendor-marketing risk: high.                                                                                                                     |
| tanstack.com as its own class                              | Not a row               | A dogfood instance of #3. It borrows content stresses from #4, #7 and #8, but introduces no architecture the list does not already test.                                                                                                                                                           |

---

## Documentation and README updates

This section is the complete documentation work that ships with the starter set. It is written as requirements: each item names the file, whether it is new or an update, and what it must contain. Paths are repo-relative and follow the catalog decision (`starters/` at the repo root of the examples); if the repo layout places examples elsewhere, keep the relative structure and update `path` values in `catalog.json` in the same change.

### Single source of truth rule

`starters/catalog.json` is the source of truth for starter selection facts: id, class, audience, `useWhen`, `doNotUseWhen`, `demonstrates`, `requires`, `scopeIn`, `scopeOut`, banner relationship, `scopeProvenance`, `status`, `path`.

- Human-facing starter lists (READMEs, docs pages) are views of the catalog. Where a view is generated, generate it from `catalog.json`; where it is hand-written, the docs check below applies.
- No README or docs page may state a starter's scope, status, or banner relationship that contradicts its catalog entry. When they disagree, the catalog wins and the prose is the bug.
- The class list, scope rule, naming rule and flowchart in this document are the source for the _concepts_; the catalog is the source for _per-starter facts_.

### Files to create or update

| File                                                                       | New / update         | Must contain                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `starters/catalog.json`                                                    | New                  | One entry per starter, per [Anatomy of an entry](#anatomy-of-an-entry). Ships with the first starter change; updated in the same change as any starter change.                                                                                                                                                        |
| `starters/README.md`                                                       | New                  | The human view of the catalog: what a starter is, the scope rule ("enough to show the architecture, but no more"), the banner distinction, the naming rule, a table of all starters (id, class, one-line use-when, status) generated or checked against `catalog.json`, and a link to the selection flowchart.        |
| `starters/<id>/README.md` (× 14)                                           | New, one per starter | Per the [per-starter README template](#per-starter-readme-template) below. No starter merges without one.                                                                                                                                                                                                             |
| Repo root `README.md`                                                      | Update               | A starters section: one paragraph on the set and its purpose (architecture coverage + starting points), the two banner apps named with their starters, and links to `starters/README.md` and `starters/catalog.json`. It must not list starters by banner name.                                                       |
| Examples index / docs landing page for examples                            | Update               | Replace any flat example list with the class-organised view: modes labelled as modes, classes in flowchart order, banner apps in a separate "reference apps" group. Existing examples that predate the set (`examples/blog`, the `data-` examples) are listed with their class mapping and rename status.             |
| Docs page: "Choosing a starter"                                            | New                  | The [selection flowchart](#selection-flowchart) in human form (diagram + text cascade), the six-step selection procedure, the neighbour traps, and the no-guessing fallback. This page and the selector skill must not diverge: both are generated from, or checked against, the flowchart in this document.          |
| Docs page: "Starter scope and banner apps"                                 | New                  | The build-scope rule, the cut-list idea (each starter states its own cut in its README), the promotion rule, the provenance tags, and the naming rule — in user-facing language.                                                                                                                                      |
| Banner reference pages: PRM, Data                                          | New                  | One page per banner app, marked **reference — read for patterns, do not clone as a starting point**. Each page lists the app's major areas with their `scopeProvenance` tags, and names its class's starter as the starting point.                                                                                    |
| Per-banner in-app notes (PRM, Data)                                        | New                  | The same `scopeProvenance` tagging inside each app (notes file or equivalent), so the tags live where an agent working in that app will read them, not only in the catalog.                                                                                                                                           |
| Existing example READMEs: `examples/blog`                                  | Update               | State its class (#5), its catalog mapping, and its held scope line (no growth toward #6).                                                                                                                                                                                                                             |
| Existing example READMEs: `data-markdown`, `data-sqlite`, `data-ecommerce` | Update, then rename  | Until renamed: a note that the `data-` prefix is a flagged naming collision with the Data banner app and a rename is scheduled. At rename: directory, README title, catalog/docs references all change in one commit.                                                                                                 |
| CONTRIBUTING / maintainer docs for examples                                | Update               | The rules a contributor needs: a starter change ships with its catalog entry change; a starter is done at its cut, not at product polish; new primitives land in the Headless UI Primitives before the canned admin adopts them (S1); counts quoted from the matrix are recounted from cells after any matrix change. |

### Per-starter README template

Every starter README follows this template. Sections marked _(from catalog)_ must match the starter's `catalog.json` entry word-for-word in substance; the README is the human rendering of that entry plus run instructions.

```markdown
# <Starter name> — <class name> (class #<n>)

**Catalog id:** `<id>` · **Status:** <exists | building | spec | planned> · **Audience:** <developer | smb-non-dev | both>
**Banner app for this class:** <none | name — reference only, do not clone as a starting point>

## Use this when _(from catalog: useWhen)_

- <trigger intent, in the requester's own words>

## Do not use this when _(from catalog: doNotUseWhen)_

- <nearest neighbour> — that is <class #n / starter id> instead.

## What this starter proves

- Seams: <S-ids> — <one line each on how this starter exercises the seam>
- Matrix stress cells: <capabilities>

## Architecture snapshot

- Auth & actors: <staff only | staff + member | staff + customer | per-agent actors | tenant-scoped>
- Rendering: <none | themed public | bespoke app shell | generated views | SSG>
- Tenancy: <single | multi>
- Transports used: <REST | typed client | MCP>
- Agent contracts used: </ask | /agent | events & Snippets | none>

## Scope

**In** _(from catalog: scopeIn)_

- <included item>

**Deliberately out** _(from catalog: scopeOut)_

- <excluded item — absent on purpose, not a bug or a TODO>

## Requires _(from catalog: requires)_

- <prerequisite: database, auth/session source, payment adapter, email provider, host app>

## Run it

<Fill from this starter's actual package manifest: install command, dev command,
seed command. Do not copy these from another starter — they must run as written
from a fresh checkout.>

## Acceptance tests

<The seam tests this starter is the acceptance instance for, and the command
that runs them. A starter is done when these pass — see the scope rule.>

## If you are building the full product

<For banner classes only: name the banner app, state that it is a separate,
larger build and a reference — and that this starter, not the banner, is the
starting point. For all other starters: state the nearest banner or larger
pattern, or omit this section.>
```

### Documentation checks (add to CI / repo checks)

- Every directory under `starters/` has a `catalog.json` entry and a `README.md`; every catalog entry's `path` exists.
- Every catalog entry names a valid class row (1–14) and valid seam ids (S1–S8).
- No starter entry uses a reserved banner name as its id (`prm`, `data`).
- Each starter README's catalog-sourced sections match its entry (id, status, scope in/out, banner relationship).
- `starters/README.md`'s starter table matches `catalog.json` (ids and statuses).
- Docs links to starters resolve to catalog `path` values.
- Any quoted matrix count in docs is recounted from the matrix cells in the same change that edits a cell.

### Documentation PR checklist

- [ ] Catalog entry added or updated in the same change as the starter change
- [ ] Starter README follows the template, with run commands verified from a fresh checkout
- [ ] `starters/README.md` table and repo root README starters section updated if ids or statuses changed
- [ ] "Choosing a starter" page and the selector skill still match the flowchart (no silent divergence)
- [ ] Banner pages / in-app notes updated if a `scopeProvenance` tag changed
- [ ] No prose anywhere calls a starter by a banner app's name

---

## Draft skill: selecting a starter

Purpose: an agent asked to build something on the CMS should not pick a starter from memory or directory names. This skill makes the pick deterministic: it executes the flowchart against `starters/catalog.json`, checks fit, and records its reasoning.

**Proposed name:** `select-cms-starter`
**Proposed location:** with the repo's other agent skills (alongside the starter catalog, so it versions with the catalog it reads). Final location is an [open decision](#open-decisions); the content below does not depend on it.

The draft below is complete enough to copy into a `SKILL.md` and use. It assumes the catalog exists; where a starter's status is not `exists`, the skill's job is to say so, not to improvise.

```markdown
---
name: select-cms-starter
description: Select the correct TanStack CMS example starter app for a build request, using the repo's starter catalog and decision flowchart. Use before starting any new CMS-based app, site, or feature build.
---

# Select a CMS starter

## Inputs

- The build request, in the requester's own words.
- `starters/catalog.json` in this repo. If it is missing, stop and report that: do not select from directory names or memory.

## Procedure

1. Restate the request as four signals before consulting the catalog:
   - audience: developer, non-developer, or both
   - primary job, in the requester's own words
   - transactional shape: does money move? are there members, customers, or tenants?
   - host: does an app or site already exist that this must live inside?
2. Walk the decision flowchart in order (Q1–Q13, hardest-to-retrofit first).
   Record the answer and the evidence for it at each question. First Yes is the
   base starter; later Yeses are composed patterns, recorded, not dropped.
3. Build the candidate set from catalog entries whose `useWhen` covers the
   primary job. If the request names an existing app, the existing-app starter
   (#3) is always a candidate.
4. Apply each candidate's `doNotUseWhen`. Standing neighbour rules:
   - members + email + paywall beats "blog" (#6 over #5)
   - a real team with permissions and approvals beats "personal app" (#11 over #10)
   - many sites from one instance pulls in #9
   - adding to a running app beats greenfield (#3 over the content class)
   - a banner app is never a pick: #10 lands on `contact-cards`, #12 lands on
     `runtime-tables`. `prm` and `data` are reference entries only.
5. Check the survivor's `requires` against what is available, and its `status`.
   - If `status` is not `exists`, report: "the right starter is <id>, and it
     does not exist yet (status: <status>) — this is a build task, not a
     starting point." Do not silently substitute a different starter.
6. Apply mode overlays if the request calls for them: `headless-api` (#1) when
   other apps or agents consume the data purely over API/MCP; `admin-only` (#2)
   for parts run entirely from the canned admin.

## Output — always state all of this

- The pick: starter id and path.
- The signals that decided it (the four signals, plus the flowchart path taken).
- Any composed patterns (later Yeses) and any mode overlay applied.
- The pick's `scopeOut` items that the request might have expected — named
  explicitly, so an absent feature is not later mistaken for a bug.
- If unresolved: the surviving candidates and the single discriminating
  question that separates them. Do not guess.

## No-guessing rule

Zero candidates, or more than one after exclusions, is a catalog gap, not a
judgement call. Surface the candidates and the discriminating question, and —
once answered — write the answer back: add it to the losing entry's
`doNotUseWhen` (or the winner's `useWhen`) in the same change, so the next
selection does not hit the same ambiguity.

## Hard rules

- Never select a banner app (PRM, Data) as a starting point.
- Never select a mode (#1, #2) instead of a class, except when the request is
  only a backend or only the canned admin (flowchart Q3/Q4).
- Never treat a starter's `scopeOut` as work to do unasked.
- The pick and its rationale go in the first summary of work. The rationale is
  part of the deliverable.
```

---

## Implementation plan

Phases follow the [lock order](#lock-order--which-seams-to-settle-first). A phase is done when its acceptance criteria pass — not when its apps feel finished.

### Phase 0 — Ratify the remaining decisions

- [x] Decide the #8 commerce fork: native commerce vs. catalog + external checkout. **Ratified (2026-11-01):** native commerce (products, variants, persisted carts, orders, and a pluggable payment adapter at the starter cut; shipping, tax, and subscriptions stay out of starter scope).
- [x] Ratify the twelve proposed starter ids in [The 14 rows at a glance](#the-14-rows-at-a-glance) and the catalog location (`starters/catalog.json`). **Ratified (2026-11-01).**
- [x] Ratify the provisional starter names Contact Cards and Runtime Tables, or rename them now (renaming later is a catalog-id change everywhere). **Ratified (2026-11-01):** `contact-cards` (Contact Cards) and `runtime-tables` (Runtime Tables).
- [x] Decide the selector skill's in-repo location. **Ratified (2026-11-01):** `.claude/skills/select-cms-starter/SKILL.md`.
- [x] Keep or drop the borderline rows #13 and #14 as built starters; if dropped, fold #13's submission/moderation stress into #10's tests and record the decision here. **Ratified (2026-11-01):** kept as `directory-listings` (#13) and `membership-course` (#14), built last and cheapest.

**Done when:** every item in [Open decisions](#open-decisions) marked "Phase 0" has a recorded answer.

### Phase 1 — Catalog and documentation scaffolding

- [x] Create `starters/catalog.json` with an entry for every row: the two existing representatives (#2 mode baseline, #5 blog) as `exists`, PRM-class and Data-class entries per their real statuses, everything else `planned` with full `useWhen` / `doNotUseWhen` / `scopeIn` / `scopeOut` from this document.
- [x] Create `starters/README.md` and the docs pages ("Choosing a starter", "Starter scope and banner apps") per [Documentation and README updates](#documentation-and-readme-updates).
- [x] Update the repo root README and the examples index.
- [x] Add the documentation checks to CI.
- [x] Install the `select-cms-starter` skill from the draft in this document.

**Done when:** an agent given a sample request can execute the selection procedure end-to-end against the catalog, and correctly reports `planned` starters as build tasks rather than starting points.

### Phase 2 — Contract seams on the cheapest representatives (S1, S2, S3, S5)

- [x] S3 + S5: build the one contract test suite (same write, same governance, every transport, including negative cases) and run it against #1 first.
- [x] S1: audit the canned admin's dependencies against the public Headless UI Primitives package; move any private primitive into the public primitives, admin adopts it second.
- [x] S2: run the add-one-field propagation test (API, MCP parameter, admin form, search) on an existing representative.

**Done when:** the contract suite is green on #1, and the S1 dependency audit finds no admin-only UI primitive.

### Phase 3 — The wedge and the canned-admin test (S7, S4 groundwork, #4)

- [x] Run the tanstack.com port against the S7 checklist; record pass/fail per item (routes unchanged, sessions survive, one DB with coexisting migrations, old URLs redirect, removal leaves a working site).
- [x] Build the #4 themed SMB starter to its cut — the canned-admin acceptance test (S1, S6).
- [x] Record the S4 actor model (staff / member / customer / tenant / agent, per-surface allow/deny table) before any of #6, #8, #9 are built.

**Done when:** the S7 checklist is fully recorded for tanstack.com, #4 passes its seam tests, and the actor matrix exists as a testable table.

### Phase 4 — The banner-class starters (Contact Cards, Runtime Tables)

- [x] Build Contact Cards to its cut (all six parts of the combination, seed data only) and run the S1/S3/S5 acceptance tests against it at starter scale.
- [x] Tag PRM's major areas with `scopeProvenance` in its catalog reference entry and in-app notes; confirm nothing in Contact Cards is PRM product scope.
- [x] Build Runtime Tables to its cut when the runtime-schema work is scheduled; run the S2 runtime propagation test and the S3 reviewed-schema-change test against it.
- [x] Tag Data's major areas the same way when the banner build starts.

**Done when:** both classes have a starter an agent can actually start from, separate from their banner apps, with catalog entries at status `exists`.

### Phase 5 — Remaining starters, in dependency order

Build order follows the lock order and the acceptance value, not row number:

- [x] #6 Editorial (needs S4 member actor + email delivery)
- [x] #8 E-commerce (needs S4 customer actor + the Phase 0 commerce decision)
- [x] #9 Multi-tenant (needs S4 tenant actor + S8 leak suite; also the best single early integration test once built)
- [x] #7 Documentation / KB (S2 versioned-schema stress)
- [x] #11 Team ops (S4 field-level RBAC)
- [x] #3 Existing-app starter (generic version of the Phase 3 port learnings)
- [x] #1 / #2 mode entries formalised as overlays over the existing representatives
- [x] #14 Membership / course, then #13 Directory last and cheapest (if kept in Phase 0)
- [x] Rename the `data-` examples, one commit each, catalog and docs updated in the same commit

**Done when:** every kept row's catalog entry reads `exists`, its README follows the template, and its seam tests pass in the factory run.

### Phase 6 — Keep the set honest

- [x] Factory / CI run keeps every starter building and passing its seam tests against the current CMS, so a change that over-optimizes for one class surfaces as another class's starter breaking.
- [x] Catalog freshness is part of every starter PR (see the documentation PR checklist).
- [x] Selection ambiguities found by agents are written back into `doNotUseWhen` / `useWhen` in the same change that resolves them.

---

## Open decisions

These are genuinely open. Everything else in this document is decided.

| #   | Decision                                                                        | Phase              | Notes                                                                                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | #8 commerce fork: native commerce, or catalog + external checkout?              | Ratified (Phase 0) | **Native commerce** at starter cut: products, variants, persisted carts, orders, and a pluggable payment adapter; shipping/tax/subscriptions stay out of starter scope.                                                                                                                                                  |
| D2  | Ratify provisional starter names: Contact Cards, Runtime Tables                 | Ratified (Phase 0) | **Ratified:** Contact Cards (`contact-cards`) for #10 and Runtime Tables (`runtime-tables`) for #12.                                                                                                                                                                                                                     |
| D3  | Ratify the twelve proposed starter ids and the `starters/catalog.json` location | Ratified (Phase 0) | **Ratified:** `headless-api`, `admin-only`, `existing-app`, `themed-smb-site`, `personal-blog`, `editorial-publication`, `documentation-kb`, `ecommerce-storefront`, `multi-tenant-fleet`, `contact-cards`, `team-ops`, `runtime-tables`, `directory-listings`, `membership-course`, located at `starters/catalog.json`. |
| D4  | Further banner apps: tanstack.com? The #4 SMB site?                             | —                  | Candidates only. Promotion is by explicit decision; tanstack.com's port belongs to #3 regardless, and #4's promotion is a go-to-market decision, not an architecture one.                                                                                                                                                |
| D5  | Keep #13 and #14 as built starters?                                             | Ratified (Phase 0) | **Kept:** both #13 (`directory-listings`) and #14 (`membership-course`) remain in the starter set and are built last at minimal starter cut.                                                                                                                                                                             |
| D6  | DAM: build a light DAM, or integrate an external one?                           | —                  | A capability question, not a class. Reopens the Media seam demotion if a real DAM enters scope.                                                                                                                                                                                                                          |
| D7  | Where does the `select-cms-starter` skill live in the repo?                     | Ratified (Phase 0) | **Ratified:** `.claude/skills/select-cms-starter/SKILL.md`, alongside the existing repo skills.                                                                                                                                                                                                                          |
| D8  | Package split for the CMS itself                                                | —                  | Pre-existing and unrelated to this set: the 4-package split vs. the single-package `@tanstack/cms-core` on main remains undecided. Recorded here only so implementers do not mistake this document for a decision on it.                                                                                                 |

---

## Evidence and sources

How the incumbents segment, in one view: nobody segments the way the original seven did. Vendors segment by buyer job + transactional shape — store, publication, portal, fleet, ops app — and treat headless/API and admin UI as features of every bucket, not buckets.

| Vendor               | Segmentation found                                                                                                                                                                                                                               | Evidence level                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| WordPress.com        | Personal blogs, corporate blogs, portfolios, business sites, ecommerce stores, newsletters, landing pages, online publications, community sites, course/education sites, review sites, photography, schools, government                          | Verified live                                |
| Payload              | Website template (blog/portfolio, publication workflow), Ecommerce template + plugin (products/variants/carts/orders/Stripe), SaaS template (announced), "CRM to LMS" as bespoke apps; "Adding to an existing app" as a first-class install path | Verified live                                |
| Strapi               | Static websites, mobile apps/PWA, ecommerce CMS, editorial sites & blogs, corporate websites; multilingual and SaaS content layers                                                                                                               | Index only                                   |
| Directus             | Headless CMS template, Simple CRM template, Agency OS (website + CRM/project tracker + client portal); wrap any existing SQL database with API + no-code studio                                                                                  | Verified live                                |
| Sanity               | E-commerce solution (catalog as data, Shopify/Salesforce Commerce sync); templates for blog, personal site, marketing site, documentation, e-commerce, directory, job board, learning platform (the latter group community-contributed)          | Verified live (solution); index (templates)  |
| Contentful           | Content hub, agile ecommerce, support portals & knowledge bases, global campaign management / localization; gated variants: intranets/extranets, paywalls                                                                                        | Index only                                   |
| Ghost                | One focused archetype: website + themes, web & email newsletters, free/paid memberships, member analytics, offers. Segments: Publishers / Creators / Businesses                                                                                  | Verified live                                |
| KeystoneJS           | No solution segmentation found — only the primitive itself (schema-as-code → generated API + Admin UI)                                                                                                                                           | Thin — see caveats                           |
| PocketBase           | Not a CMS segmentation: backend-in-1-file for web/mobile app backends, MVPs/small SaaS, internal tools/admin panels                                                                                                                              | Index only                                   |
| Airtable / FileMaker | The data-app universe: CRM, editorial/content calendar, project tracker, inventory, product catalog, issue tracking (Airtable); inventory, content, project, contact, job tracking, service orders (Claris FileMaker)                            | Claris verified live; Airtable via secondary |

### Where the evidence is thin

- KeystoneJS publishes no use-case segmentation at all — its absence of new classes is weak evidence of absence.
- Sanity's directory, job-board and LMS templates are community exchange items, not Sanity solutions.
- Strapi and Contentful claims rest partly on partner/secondary pages quoting vendor use-case lists (index only, not verified live) — though the quoted lists are consistent across two independent secondary sources each.
- Airtable's official solutions pages were not retrieved directly; its segmentation comes via secondary summaries plus its G2 listing.
- The AI-generation framing of class #12 is currently vendor marketing; the architectural stress (runtime schema change) is the durable part.
- Could not verify: Strapi's and Contentful's own current /solutions page taxonomies directly; KeystoneJS current (v6+) vendor use-case pages (none found); Airtable's official taxonomy at first hand; whether Payload's announced "SaaS template" shipped (it was "coming soon" in the vendor guide found; not relied on for any row).
- No X/Twitter sources were used.

### Sources

All read 2026-10-31. "Verified live" = opened and read in full; "index" = search-result text only.

- WordPress.com — What is WordPress used for (verified live): https://wordpress.com/go/website-building/what-is-wordpress-com-used-for
- Payload — Ecommerce Overview docs (verified live): https://payloadcms.com/docs/ecommerce/overview
- Payload — Installation / Adding to an existing app (verified live): https://payloadcms.com/docs/beta/getting-started/installation
- Payload — Guide to Next.js with Payload: templates incl. Website, Ecommerce, SaaS (index): https://payloadcms.com/posts/blog/the-ultimate-guide-to-using-nextjs-with-payload
- Payload — Headless e-commerce use case (index): https://payloadcms.com/use-cases/headless-ecommerce
- Strapi — traditional use cases: static, mobile, ecommerce, editorial, corporate (index): https://cloudclusters.io/cloud/strapi
- Strapi — use-case analysis incl. ecommerce catalogs, multilingual, SaaS (index): https://aalpha.net/articles/what-is-strapi-cms
- Directus — Simple CRM template (verified live): https://directus.com/templates/simple-crm
- Directus — Agency OS template (verified live): https://directus.com/templates/agency-os
- Directus — Best Headless CMS in 2026: existing-database positioning (index): https://directus.com/resources/best-headless-cms-in-2026
- Sanity — for eCommerce solution (verified live): https://sanity.io/solution/e-commerce
- Sanity — template exchange: blog, marketing, docs, directory, job board, learning (index): https://sanity.io/exchange/type=templates/page=4
- Contentful — use cases: content hub, agile ecommerce, support portals/knowledge bases, global campaigns (index, via Netlify): https://netlify.com/technology-partners/contentful
- Contentful — embargoed assets: intranets, paywalls, launches (index): https://contentful.com/blog/authorized-personnel-only-embargoed-assets
- Ghost — homepage: publishing, newsletters, paid memberships, themes (verified live): https://ghost.org
- KeystoneJS — secondary use-case roundup; no vendor segmentation found (index): https://jekyllpad.com/blog/headless-cms-open-source
- PocketBase — official homepage: backend in 1 file (index): https://pocketbase.io
- PocketBase — use cases: app backends, MVPs, realtime, internal tools (index): https://railway.com/deploy/pocketbase-backend
- Airtable — 15 use cases across sales/marketing/PM/ecommerce-SMB/product (index): https://softr.io/blog/airtable-use-cases
- Claris FileMaker — uses & templates: inventory, content, project, contact, job tracking, service (verified live): https://content.claris.com/discover_filemaker_uses
- WordPress Multisite — agency/org networks, super- vs site-admin (index): https://blog.hostdango.com/wordpress-multisite-when-it-makes-sense
- Payload multi-tenancy for agencies (index): https://webiny.com/blog/best-cms-for-agencies-multiple-client-sites
- WordPress directory plugins — directories, job boards, real estate, classifieds, marketplaces (index): https://directorist.com/blog/best-wordpress-directory-plugins
- WordPress LMS plugins — course vs membership vs cohort vs community shapes (index): https://buddyboss.com/blog/best-learning-management-systems-for-wordpress
- DAM vs CMS — DAM as a distinct, integratable system (index): https://cloudinary.com/guides/digital-asset-management/dam-vs-cms

Two sources from the audit are not linked here because their URLs were not captured in full: the Payload Website Template listing on Vercel, and Sanity's starter-projects blog post. Both were index-level evidence only and no row depends on either alone.
