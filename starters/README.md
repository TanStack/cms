# TanStack CMS Starters

[`starters/catalog.json`](./catalog.json) is the single machine-readable source of truth for the TanStack CMS starter set: 12 application classes and 2 delivery modes, plus 2 banner reference apps. Agents and humans use this catalog and the [selection flowchart](../docs/getting-started/choosing-a-starter.md) to pick the right starting point for a new project.

## What a starter is (the build-scope rule)

Every row in the 14-row starter set ships as a runnable example starter app whose scope is **"enough app to show the architecture for that type of app, but no more."**

- A starter is done when its seam acceptance tests pass and a fresh project can be started from it without untangling demo scaffolding — not when it feels like a finished product.
- Each starter README states its cut (`scopeIn` and `scopeOut` from [`catalog.json`](./catalog.json)). Absent features in `scopeOut` are excluded on purpose so neighbouring classes do not re-merge.
- Modes (`headless-api` #1 and `admin-only` #2) are delivery modes, not market classes. Unless the deliverable is purely a headless backend or purely the canned admin, pick a class starter (#3–#14) first and apply the mode as an overlay.

## Banner apps vs. starters (and the naming rule)

Two classes also have **banner apps** — complete, deployable products that prove the architecture survives contact with a full application:

| Class                                                     | Starter (clone to start a new project)                              | Banner app (reference only — do not clone)      |
| --------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------- |
| #10 Bespoke domain app on the CMS database                | **Contact Cards** (`contact-cards` at `starters/contact-cards/`)    | **PRM** (`prm` at [`app/prm/`](../app/prm))     |
| #12 Generated app — user/AI-defined schema, forms & views | **Runtime Tables** (`runtime-tables` at `starters/runtime-tables/`) | **Data** (`data` at [`app/base/`](../app/base)) |

**Naming rule:** a name refers to exactly one app. `"PRM"` names the #10 banner app only; `"Data"` names the #12 banner app only. Never select or clone a banner app as a starting point — banner apps carry product depth (`PRODUCT`-tagged in their [`SCOPE.md`](../app/prm/SCOPE.md) files) that you would have to untangle before writing your own app.

## Starter catalog

<!-- STARTERS_TABLE_START -->

| Row | ID                      | Kind  | Class / Mode                                          | Primary Use-When                                                                                                                             | Status   | Path                                                          |
| --- | ----------------------- | ----- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------- |
| #1  | `headless-api`          | mode  | Headless / API-only backend                           | the deliverable is only a backend serving structured content over REST, typed client, and MCP with no site of its own                        | `exists` | [`starters/headless-api/`](./headless-api/)                   |
| #2  | `admin-only`            | mode  | Admin-only CMS — no frontend                          | an ops or content team manages all data solely inside the canned admin (/content, /review, /agent) with no public site and no custom screens | `exists` | [`starters/admin-only/`](./admin-only/)                       |
| #3  | `existing-app`          | class | Existing app adds CMS later                           | an app or site already exists and the CMS must live inside it, reusing its database, login, and routing                                      | `exists` | [`starters/existing-app/`](./existing-app/)                   |
| #4  | `themed-smb-site`       | class | Themed marketing / SMB site                           | a business, consultancy, nonprofit, or local service site built from a theme with brochure pages, services, a contact form, and local SEO    | `exists` | [`starters/themed-smb-site/`](./themed-smb-site/)             |
| #5  | `personal-blog`         | class | Personal blog & portfolio                             | a solo writer or creator wants a static blog plus project portfolio                                                                          | `exists` | [`examples/blog/`](../examples/blog/)                         |
| #6  | `editorial-publication` | class | Editorial publication                                 | a multi-author news site, magazine, or Ghost-style paid newsletter                                                                           | `exists` | [`starters/editorial-publication/`](./editorial-publication/) |
| #7  | `documentation-kb`      | class | Documentation / knowledge base / help centre          | product documentation versioned alongside software releases with hierarchical navigation                                                     | `exists` | [`starters/documentation-kb/`](./documentation-kb/)           |
| #8  | `ecommerce-storefront`  | class | E-commerce / storefront & catalog                     | an online store selling products with variants, prices, a persisted cart, orders, and checkout                                               | `exists` | [`starters/ecommerce-storefront/`](./ecommerce-storefront/)   |
| #9  | `multi-tenant-fleet`    | class | Multi-site / multi-tenant / agency fleet              | an agency, franchise, or SaaS platform runs many separate client or location sites from a single deployment                                  | `exists` | [`starters/multi-tenant-fleet/`](./multi-tenant-fleet/)       |
| #10 | `contact-cards`         | class | Bespoke domain app on the CMS database                | a personal/small-team app over relationship or contact data                                                                                  | `exists` | [`starters/contact-cards/`](./contact-cards/)                 |
| #11 | `team-ops`              | class | Team internal / ops app                               | a staff-only inventory, job-tracking, or approvals app for a team with zero public website                                                   | `exists` | [`starters/team-ops/`](./team-ops/)                           |
| #12 | `runtime-tables`        | class | Generated app — user/AI-defined schema, forms & views | non-developers or an AI define and mutate tables, fields, forms, and views at runtime in plain language with no code deploy                  | `exists` | [`starters/runtime-tables/`](./runtime-tables/)               |
| #13 | `directory-listings`    | class | Directory / listings / marketplace                    | strangers submit listings (a local business directory, job board, or classifieds site) that require moderation or claiming                   | `exists` | [`starters/directory-listings/`](./directory-listings/)       |
| #14 | `membership-course`     | class | Gated membership, course & community                  | a course or learning site where members enrol and carry per-person progress state across lessons                                             | `exists` | [`starters/membership-course/`](./membership-course/)         |

### Banner reference apps (read for patterns, never clone)

| Class | Banner ID | Name                                                                    | Starter to use instead | Status     | Path                        |
| ----- | --------- | ----------------------------------------------------------------------- | ---------------------- | ---------- | --------------------------- |
| #10   | `prm`     | Bespoke domain app on the CMS database (PRM banner app)                 | `contact-cards`        | `building` | [`app/prm/`](../app/prm/)   |
| #12   | `data`    | Generated app — user/AI-defined schema, forms & views (Data banner app) | `runtime-tables`       | `building` | [`app/base/`](../app/base/) |

<!-- STARTERS_TABLE_END -->

## Selecting a starter

See [Choosing a Starter](../docs/getting-started/choosing-a-starter.md) for the decision flowchart (Q1–Q13, ordered from hardest-to-retrofit to easiest-to-change) and the six-step selection procedure, or use the [`select-cms-starter`](../.claude/skills/select-cms-starter/SKILL.md) agent skill.

## Contributing a starter

Maintainers and agents working on starters must follow these rules (enforced in CI by `pnpm test:starters`):

1. **Every starter change ships with its `catalog.json` change.** If a starter's status, scope, prerequisites, or path changes, update [`starters/catalog.json`](./catalog.json), the starter's `README.md`, and regenerate the table above with `pnpm tsx scripts/verify-starters.ts --write` in the same commit.
2. **Stop at the cut line.** A starter is complete when its seam acceptance tests pass, not at product polish. Do not borrow features from a neighbouring class.
3. **Canned Admin is built on the Headless UI Primitives (seam S1).** Any new UI primitive needed by a starter or by the canned admin lands in the public Headless UI Primitives surface first; the canned admin adopts it second.
4. **Banner features require `scopeProvenance` tags.** Every major area of `app/prm` and `app/base` must be tagged `architecture` (naming its seam) or `product` in both [`catalog.json`](./catalog.json) and the app's `SCOPE.md`.
5. **Recount capability matrix totals from cells.** Whenever a cell in [`ARCHITECTURE.md`](./ARCHITECTURE.md) changes, recount any quoted totals directly from the matrix cells in the same change.
