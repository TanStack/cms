# Summit Home Services — WordPress vs TanStack CMS

The same local-service-business site built twice. This file records the
evaluation. **Pass 1** (below) covers the customer-facing UI and performance.
**Pass 2** (editing experience) is outlined at the end and not yet run.

- WordPress: real WordPress 6.7 + Astra + Contact Form 7, Docker, `localhost:8080`
- TanStack CMS: a TanStack Start app, `localhost:3020` (dev) / `localhost:3030` (prod build)

---

## Pass 1 — Customer-facing UI + performance

### Verdict

The TanStack CMS site **reproduces the WordPress site's UI faithfully and
improves on it**, and it is **faster to first paint and to interactive**, with a
much leaner DOM. It ships **more first-load JavaScript** than this (deliberately
minimal) WordPress build, but that bundle is cached once and amortized across
instant client-side navigation, where WordPress reloads the whole page every
time.

### UI parity

Every page exists on both, with the same content and structure:

| Page | WordPress | TanStack CMS | Notes |
| --- | --- | --- | --- |
| Home | ✅ | ✅ | Hero, trust bar, 3 service cards, "why choose us", CTA band |
| Services | ✅ | ✅ | Hero, 6-service grid, per-service detail, CTA |
| About | ✅ | ✅ | Story, 4 values, stat bar, CTA |
| Reviews | ✅ | ✅ | 6 testimonials, 4.9/5, CTA |
| Contact | ✅ | ✅ | Details + lead form (CF7 on WP, native form on TanStack) |
| Blog + 3 posts | ✅ | ✅ | List + article pages |

Where the TanStack build is **better**:

- **Sticky header with a persistent "Call" CTA button** — the Astra header is
  static and has no call-to-action.
- **Correct nav order** (Home, Services, About, Reviews, Blog, Contact). The
  WordPress menu rendered alphabetically (About, Blog, Contact, Home, …) because
  Astra fell back to listing pages.
- **Consistent button styling.** On WordPress the hero's secondary "Call" button
  picked up Astra's blue link color instead of the intended outline style.
- **No redundant page title.** Astra prints an `<h1>Home</h1>` above the hero on
  every page; the TanStack pages don't.
- **Leaner markup** (see DOM nodes below), which is easier to style and faster to
  render.

### Performance (home page, production builds, local)

Measured in Chrome via the Navigation/Resource Timing APIs.

| Metric | WordPress | TanStack CMS | Winner |
| --- | --- | --- | --- |
| TTFB (server render) | 71 ms | **20 ms** | TanStack (3.5× faster) |
| First Contentful Paint | 120 ms | **68 ms** | TanStack (1.8× faster) |
| DOMContentLoaded | 103 ms | **46 ms** | TanStack |
| Load event | 106 ms | **87 ms** | TanStack |
| DOM nodes | 193 | **98** | TanStack (half the nodes) |
| Requests | 10 | 10 | tie |
| First-load transfer | **~44 KB** | ~185 KB (gzip) / ~160 KB (brotli) | WordPress |

First-load transfer breakdown (TanStack, compressed):

| Asset | raw | gzip | brotli |
| --- | --- | --- | --- |
| `index-*.js` (React + router) | 290 KB | 91 KB | 79 KB |
| `cms.renderers-*.js` (blocks + markdown) | 142 KB | 41 KB | 37 KB |
| `start-*.js` | 106 KB | 37 KB | 32 KB |
| `styles.css` | 49 KB | 9 KB | 7 KB |
| HTML document | 12 KB | ~4 KB | ~4 KB |

> The local nitro server serves JS **uncompressed** (so the raw browser-reported
> total is ~620 KB). Any real host/CDN sends the gzip/brotli figures above —
> hence the ~160–185 KB first-load number. WordPress's transfer is already
> compressed by Apache.

### How to read this honestly

- **TanStack is faster where a first-time visitor feels it**: time to first byte,
  first paint, and a rendered, interactive page. It also ships half the DOM.
- **WordPress sends fewer first-load bytes** — because it ships almost no
  JavaScript. But two caveats make this a best case for WordPress:
  1. This WordPress build is **deliberately minimal** (Astra + a little content,
     no page builder, sliders, web fonts, analytics, chat widget, or marketing
     pixels). Typical SMB WordPress sites ship **2–5 MB** and are much slower.
     The TanStack bundle is roughly fixed regardless of how rich the site gets.
  2. The React bundle is a **one-time, cached** cost. On the **second page view
     and every navigation after**, TanStack does client-side routing — it fetches
     only a small JSON payload and re-renders, no full document, no re-parse.
     WordPress does a **full page reload and server render on every click**.

So on a single bounce-and-leave visit to a bare-bones site, WordPress transfers
less. On a real multi-page session, or against a realistically-built WordPress
site, TanStack's render speed and instant navigation win.

### Reproduce

```bash
# WordPress (prod-ish PHP):   http://localhost:8080
cd wordpress && docker compose up -d db wordpress

# TanStack prod build:        http://localhost:3030
pnpm --filter wp-vs-tanstack build
cd examples/wp-vs-tanstack && PORT=3030 node .output/server/index.mjs
```

Then, in a page's console:

```js
const n = performance.getEntriesByType('navigation')[0]
const fcp = performance.getEntriesByType('paint').find(p => p.name==='first-contentful-paint')
;({ ttfb: n.responseStart, fcp: fcp?.startTime, load: n.loadEventEnd,
    dom: document.getElementsByTagName('*').length })
```

#### Build note

The embedded PGlite store doesn't currently copy its engine data image and
`pg_trgm` extension tarball into the nitro `.output` bundle, so the prod server
needs these copied once after `build`:

```bash
SRC=node_modules/.pnpm/@electric-sql+pglite@0.5.15/node_modules/@electric-sql/pglite/dist
OUT=examples/wp-vs-tanstack/.output/server
cp "$SRC/pglite.data" "$OUT/_ssr/pglite.data"
cp "$SRC/pg_trgm.tar.gz" "$OUT/pg_trgm.tar.gz"
```

(Filed as a gap: embedded-Postgres production bundling. A `node:sqlite` or
server-Postgres store avoids it.)

---

## Pass 2 — Editing experience (not yet run)

Next pass compares authoring and management:

- WordPress: `wp-admin` — the block editor (Gutenberg), menus, plugins, Contact
  Form 7 entries.
- TanStack CMS: the admin at `/cms` — the content list, the block/field editor
  for the marketing pages (the same `hero`, `featureGrid`, `testimonials`, … the
  public site renders), drafts/review, and the on-page editor.

Target: authoring on TanStack CMS should be more modern (typed content model,
structured blocks, live preview, AI assistance) and less plugin-dependent.
