---
title: Theming & Layout Variants
id: theming-and-variants
order: 3
description: "Skin the public site with CmsTheme design tokens, font links, and the default, blog, and docs layout variants; read the theme in your own components with getTheme() and themeCss()."
keywords:
  - tanstack cms
  - theming
  - CmsTheme
  - CmsVariant
  - DEFAULT_TOKENS
  - getTheme
  - themeCss
  - docs layout
  - blog layout
---

Every TanStack CMS app uses the same route set from `@tanstack/cms-ui-react`, yet a migrated documentation site, a blog, and a marketing site can each look like their own product. `defineCms({ theme })` controls this with two mechanisms:

1. **Layout variant** (`CmsVariant`) — how the home page (`/`) and page route (`/p/$id`) arrange navigation and content: `'default'`, `'blog'`, or `'docs'`.
2. **Design tokens** (`theme.tokens`) — overrides for the `--cms-*` CSS custom properties that the public shell and block renderers are styled with.

The admin UI (`/content`, `/edit/$collection/$id`, `/agent`, `/review`, `/settings`) keeps a neutral look in every app; only the brand name follows `theme.name`. Admin strings and locale are configured separately with `defineCms({ admin: { locale, messages } })` (see [`adminT`](../api/cms-ui-react#admin-i18n)).

## Configuring the theme

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  theme: {
    name: 'Acme Docs',
    tagline: 'Product guides and API reference',
    variant: 'docs',
    footer: '© 2026 Acme Corp',
    fontLinks: [
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=JetBrains+Mono&display=swap',
    ],
    tokens: {
      bg: '#0f172a',
      surface: '#1e293b',
      fg: '#e2e8f0',
      muted: '#94a3b8',
      border: '#334155',
      heading: '#f8fafc',
      accent: '#38bdf8',
      'accent-fg': '#0f172a',
      'accent-soft': '#1e293b',
      'header-bg': '#0f172a',
      'sidebar-bg': '#0f172a',
      'font-body': '"Inter", system-ui, sans-serif',
      'font-mono': '"JetBrains Mono", monospace',
      radius: '0.5rem',
    },
  },
})
```

| `theme` option | Default | Description |
| --- | --- | --- |
| `name` | `'TanStack CMS'` | Site name in the header, page titles, and the admin brand. |
| `tagline` | `''` | Shown next to the name and on the blog home hero. |
| `variant` | `'default'` | Layout family (below). |
| `footer` | `© <name>` | Footer text. |
| `tokens` | `{}` | Token overrides, keyed **without** the `--cms-` prefix. |
| `fontLinks` | `[]` | Stylesheet URLs added to `<head>` (e.g. Google Fonts) so font tokens load. |

## Layout variants

| Variant | Home (`/`) | Page (`/p/$id`) | Post (`/post/$id`) |
| --- | --- | --- | --- |
| `'default'` | Published documents grouped by collection in a centered column. | Centered column with top nav. | Centered article. |
| `'blog'` | The tagline, a featured card for the first published post, and a card grid of the rest (up to 50 posts). | Centered column with top nav. | Centered article. |
| `'docs'` | `DocsLayout` with the sidebar tree, rendering the page whose slug is `/`. | `DocsLayout` sidebar plus article and "On this page" outline. | Centered article. |

### How the docs sidebar is built

With `variant: 'docs'`, `DocsLayout` builds the sidebar from the `page` collection:

- The page with slug `/` is the docs home and is not listed.
- Other pages are grouped by the first segment of their slug (`/start/installation` → group `start`, labeled "Start here"; `/guides/widgets` → "Guides").
- Groups sort as `start`, `guides`, `guide`, `reference`, `api`, then any others alphabetically.
- Within a group, pages sort by `sidebarOrder` (a `number` field, default `0`) and show `sidebarLabel` (falling back to `title`). Add those two fields to your `page` collection to control the order and labels.

## Design tokens

`getTheme()` merges `theme.tokens` over `DEFAULT_TOKENS`. The root route of `@tanstack/cms-ui-react` writes the result into a `<style>` tag (via `themeCss()`) ahead of the package stylesheet, so your values override the stylesheet's fallbacks.

| Token | CSS variable | Default | Used for |
| --- | --- | --- | --- |
| `bg` | `--cms-bg` | `#fafafa` | Page background |
| `surface` | `--cms-surface` | `#ffffff` | Cards and raised surfaces |
| `fg` | `--cms-fg` | `#171717` | Body text |
| `muted` | `--cms-muted` | `#737373` | Secondary text |
| `border` | `--cms-border` | `#e5e5e5` | Dividers and borders |
| `heading` | `--cms-heading` | `#0a0a0a` | Headings; hero background |
| `accent` | `--cms-accent` | `#4f46e5` | Links, buttons, focus rings |
| `accent-fg` | `--cms-accent-fg` | `#ffffff` | Text on accent backgrounds |
| `accent-soft` | `--cms-accent-soft` | `#eef2ff` | Callout and CTA backgrounds |
| `header-bg` | `--cms-header-bg` | `#ffffff` | Site header |
| `sidebar-bg` | `--cms-sidebar-bg` | `#ffffff` | Docs sidebar |
| `font-body` | `--cms-font-body` | system sans stack | Body font |
| `font-heading` | `--cms-font-heading` | `var(--cms-font-body)` | Heading font |
| `font-mono` | `--cms-font-mono` | system mono stack | Code font |
| `radius` | `--cms-radius` | `0.75rem` | Corner radius of blocks, cards, images |
| `content-width` | `--cms-content-width` | `44rem` | Reading column width |
| `page-width` | `--cms-page-width` | `64rem` | Outer container width |

You can add your own tokens too: any key in `theme.tokens` becomes a `--cms-<key>` variable.

## Using the theme in your components

`getTheme()` and `themeCss()` from `@tanstack/cms-core` work on the server and the client:

```tsx validate=type
import { getTheme } from '@tanstack/cms-core'

export function Banner() {
  const { name, tagline, tokens } = getTheme()
  return (
    <div style={{ background: tokens['accent-soft'], color: tokens.heading }}>
      <strong>{name}</strong> — {tagline}
    </div>
  )
}
```

In Tailwind classes, reference the variables directly: `bg-[var(--cms-surface)]`, `text-[var(--cms-muted)]`, `rounded-[var(--cms-radius)]`.

If you replace the root route (`createRoutes(definition, { rootFile })`), keep the theme working by importing `@tanstack/cms-ui-react/styles.css` and rendering `themeCss(getTheme())` into a `<style>` tag in `<head>`, plus `getTheme().fontLinks` as stylesheet links.

## Next steps

- [Building Pages & Custom Routes](./building-pages) — `SiteShell` and `DocsLayout` in your own routes.
- [On-Page Visual & AI Editor](../agents/on-page-editor) — editing on themed pages.
- [From Astro Starlight](../migration/from-astro-starlight) — the `docs` variant in a migration.
- [From WordPress](../migration/from-wordpress) — the `blog` variant in a migration.
