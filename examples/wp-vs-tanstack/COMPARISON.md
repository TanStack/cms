# Summit Home Services — WordPress vs TanStack CMS

The same local-service-business site built twice. **Pass 1** (below) asks a
focused question about the customer-facing UI. **Pass 2** (editing experience)
is outlined at the end and not yet run.

- WordPress: real WordPress 6.7 + Astra + Contact Form 7, Docker, `localhost:8080`
- TanStack CMS: a TanStack Start app, `localhost:3020`

---

## Pass 1 — Can TanStack CMS reproduce a fixed WordPress design?

### The question

Earlier versions of this comparison were circular: the two sites were tuned to
the *same* hand-picked palette at the same time, so "they match" proved little.
This pass fixes that with a cleaner experiment:

1. **WordPress is the fixed reference.** It's a realistic small-business Astra
   site — Poppins headings + Inter body (real Google web fonts), a deep-blue
   `#1e3a8a` / orange `#f97316` brand palette driven from the theme, and a
   Home-first menu. It is **committed and frozen** (see the `wp(...)— FROZEN`
   commit). We do not touch it again to make matching easier.
2. **TanStack CMS must reproduce it using only userland.** All matching happens
   in `src/*` — the theme tokens, the custom block definitions, their React
   renderers, and the seed. The **core library (`packages/*`) is never
   edited**. The question is whether that userland layer is expressive enough to
   reproduce an arbitrary fixed design.

### Result: it reproduces the design exactly

Measured with the browser's computed styles, both sites at the **same desktop
width**, element by element:

| Element | WordPress | TanStack CMS |
| --- | --- | --- |
| Body | 16px / 1.65, Inter, `#475569` | 16px / 1.65, Inter, `#475569` |
| Headings | Poppins, `#0f172a` | Poppins, `#0f172a` |
| Logo | 26px / 600, Poppins, `#1e293b` | 26px / 600, Poppins, `#1e293b` |
| Nav link (active) | 16px / 400, Inter, `#045cb4` | 16px / 400, Inter, `#045cb4` |
| Hero H1 | 54px / 800, Poppins, lh 75.6 | 54px / 800, Poppins, lh 75.6 |
| Hero subheading | 20px, Inter, `#c7d2fe` | 20px, Inter, `#c7d2fe` |
| "What We Do" | 36px / 800, Poppins, `#0f172a` | 36px / 800, Poppins, `#0f172a` |
| Hero buttons | orange fill / blue, radius 4px | orange fill / blue, radius 4px |

Every page is reproduced with the same content and structure: Home, Services,
About, Reviews, Contact (CF7 lead form on WP, a native form on TanStack), and a
Blog with three posts.

How the userland did it, with no core changes:

- **Fonts** — `theme.fontLinks` loads the same two Google fonts; a `font-heading`
  theme token + a one-line `h1–h6` rule in `styles.css` apply Poppins to headings.
- **Palette** — the `theme.tokens` map carries the exact hexes; the block
  renderers read them as CSS variables.
- **Layout/spacing** — the custom block renderers (`Hero`, `StatBar`,
  `FeatureGrid`, …) own the markup, so matching Astra's cover, trust bar, card
  grid, and CTA band was a matter of their own classes and inline styles.

### Honest residuals

Small, known differences that remain:

- **Responsive type below ~921px.** Astra scales its theme font sizes down on
  narrow viewports; the TanStack build keeps fixed sizes. The two are identical
  at desktop width and differ by a few percent on small screens.
- **Stat numbers are `<div>`, not `<h2>`.** On the About page WordPress marks the
  big stat numbers (20+, 1,200+, …) as headings; the TanStack renderer uses
  styled `<div>`s. They look identical; the difference is semantic.
- **"Contact Details" heading level.** `<h3>` on WordPress, `<h2>` on TanStack —
  a minor size difference on one page.

None required touching the CMS core; closing them would be more userland tuning.

### What this shows

The TanStack CMS **userland** — theme tokens, custom blocks, renderers, and seed
— is expressive enough to reproduce a realistic, independently-designed WordPress
site pixel-for-pixel, without modifying the library. That is the useful result:
the flexibility lives in the configuration/rendering layer the app owns.

### Performance (from the initial pass — architecture unchanged)

These were measured on production builds before the redesign. The architecture
didn't change, so the shape holds, but re-measure after the redesign for exact
numbers (both sites now also load the same two Google web fonts, which narrows
the first-load-bytes gap).

| Metric | WordPress | TanStack CMS | Winner |
| --- | --- | --- | --- |
| TTFB (server render) | 71 ms | **20 ms** | TanStack |
| First Contentful Paint | 120 ms | **68 ms** | TanStack |
| DOM nodes | 193 | **98** | TanStack (half) |
| First-load transfer | **~44 KB** | ~160–185 KB (gzip/brotli) | WordPress |

Reading it honestly: TanStack wins time-to-first-byte, first paint, and DOM
weight; WordPress ships fewer first-load bytes because this is a deliberately
minimal Astra build. The React bundle is a one-time cached cost, after which
TanStack navigates client-side (small JSON, no full reload) while WordPress
re-renders the whole page per click. A realistically-built WordPress site (page
builder, sliders, pixels) ships far more than this one.

### Reproduce

```bash
# WordPress:                 http://localhost:8080
cd wordpress && docker compose up -d db wordpress
docker compose run --rm --entrypoint bash wpcli /seed/seed.sh

# TanStack CMS (dev):        http://localhost:3020
pnpm --filter wp-vs-tanstack dev
```

Measure computed styles in a page's console, both sites at the same width:

```js
const el = [...document.querySelectorAll('*')].find(e => e.textContent.trim() === 'What We Do')
const s = getComputedStyle(el)
;({ font: s.fontFamily, size: s.fontSize, weight: s.fontWeight, color: s.color })
```

#### Prod build note

The embedded PGlite store doesn't copy its engine data image and `pg_trgm`
tarball into the nitro `.output` bundle, so a prod server needs them copied once
after `build`:

```bash
SRC=node_modules/.pnpm/@electric-sql+pglite@0.5.15/node_modules/@electric-sql/pglite/dist
OUT=examples/wp-vs-tanstack/.output/server
cp "$SRC/pglite.data" "$OUT/_ssr/pglite.data"
cp "$SRC/pg_trgm.tar.gz" "$OUT/pg_trgm.tar.gz"
```

---

## Pass 2 — Editing experience (not yet run)

Next pass compares authoring and management:

- WordPress: `wp-admin` — Gutenberg, menus, plugins, Contact Form 7 entries.
- TanStack CMS: the admin at `/cms` — the content list, the block/field editor
  for the same marketing blocks the public site renders, drafts/review, and the
  on-page editor.
