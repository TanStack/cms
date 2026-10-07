---
title: Theming & Layout Variants
id: theming-and-variants
order: 3
description: "Skin the public shell and block renderer in @tanstack/cms-core using CmsTheme design tokens, Google Fonts links, and the default, blog, and docs layout variants."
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

Every app built on `@tanstack/cms-core` shares the same core route files, yet a migrated Astro Starlight docs site, an EmDash blog, and a WordPress publication each look like their source CMS.

`defineCms({ theme })` controls this through two mechanisms:

1. **Layout variants (`CmsVariant`)** — Selects how the public home route (`/`) and page route (`/p/$id`) arrange navigation and content (`'default'`, `'blog'`, or `'docs'`).
2. **Design tokens (`theme.tokens`)** — Overrides `--cms-*` CSS custom properties injected into `<head>` on SSR and client render.

The admin UI (`/content`, `/edit/$collection/$id`, `/agent`, `/review`) intentionally keeps the neutral TanStack admin look across every app; only the brand name in `AdminShell` follows `theme.name`.

## Configuring `theme` in `defineCms()`

```typescript
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections,
  blockTypes,
  theme: {
    name: 'Acme Docs',
    tagline: 'Product guides and API reference',
    variant: 'docs',
    footer: '© 2026 Acme Corp · Built on TanStack CMS',
    fontLinks: [
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono&display=swap',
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

## Public Layout Variants (`CmsVariant`)

Set `theme.variant` to choose the public layout family:

| Variant | Home Route (`/`) | Page Route (`/p/$id`) | Post Route (`/post/$id`) |
|---|---|---|---|
| `'default'` | Lists published documents grouped by collection in a centered column | Centered column (`max-width: var(--cms-content-width)`) with top nav | Centered article with `InteractivePostContent` |
| `'blog'` | Featured hero card for the first published post + 3-column post card grid + tagline | Centered column with top nav | Centered article with `InteractivePostContent` |
| `'docs'` | Full-width `DocsLayout` with left sidebar nav tree; renders the `page` whose `slug === '/'` via `InteractivePageContent` | `DocsLayout` left sidebar nav tree + article column | Centered article with `InteractivePostContent` |

### How the `'docs'` Sidebar Tree Works (`DocsLayout`)

When `theme.variant === 'docs'`, `DocsLayout` builds a grouped left sidebar navigation tree automatically from your `page` collection:

- Pages with `slug === '/'` are treated as the docs root index (rendered at `/`) and excluded from the sidebar list.
- Remaining pages are grouped by the first segment of their `slug` (e.g., `/start/installation` → group `'start'`, labeled `"Start here"`; `/guides/widgets` → group `'guides'`, labeled `"Guides"`).
- Groups sort in canonical docs order: `start`, `guides`, `guide`, `reference`, `api`, followed alphabetically by any custom segments.
- Within each group, pages sort by `sidebarOrder` (`number`, default `0`) and display `sidebarLabel` (falling back to `title`). Unpublished pages remain visible in the sidebar with a `·draft` suffix.

## Semantic Design Tokens (`DEFAULT_TOKENS`)

Keys in `theme.tokens` are CSS custom property names **without** the `--cms-` prefix. `getTheme()` merges your overrides over `DEFAULT_TOKENS`, and `themeCss(theme)` serializes them into a `:root { --cms-*: ... }` stylesheet injected by `__root.tsx`:

| Token Key | CSS Variable | Default Value | Purpose |
|---|---|---|---|
| `bg` | `--cms-bg` | `'#fafafa'` | Page background |
| `surface` | `--cms-surface` | `'#ffffff'` | Card and elevated surface background |
| `fg` | `--cms-fg` | `'#171717'` | Primary body text color |
| `muted` | `--cms-muted` | `'#737373'` | Secondary / metadata text color |
| `border` | `--cms-border` | `'#e5e5e5'` | Dividers, card borders, and table borders |
| `heading` | `--cms-heading` | `'#0a0a0a'` | Headings and hero block background |
| `accent` | `--cms-accent` | `'#4f46e5'` | Links, primary buttons, and selection rings |
| `accent-fg` | `--cms-accent-fg` | `'#ffffff'` | Foreground text on `--cms-accent` backgrounds |
| `accent-soft` | `--cms-accent-soft` | `'#eef2ff'` | Callout / CTA background and hover tint |
| `header-bg` | `--cms-header-bg` | `'#ffffff'` | Top navigation header background |
| `sidebar-bg` | `--cms-sidebar-bg` | `'#ffffff'` | Docs sidebar background |
| `font-body` | `--cms-font-body` | System sans stack | Body font family |
| `font-heading` | `--cms-font-heading` | `'var(--cms-font-body)'` | Heading font family |
| `font-mono` | `--cms-font-mono` | System mono stack | Code and preformatted font family |
| `radius` | `--cms-radius` | `'0.75rem'` | Border radius for blocks, cards, and images |
| `content-width` | `--cms-content-width` | `'44rem'` | Reading column max width |
| `page-width` | `--cms-page-width` | `'64rem'` | Outer shell container max width |

## Reading the Theme in Custom Components

Call `getTheme()` from `@tanstack/cms-core` in any SSR or client component:

```tsx
import { getTheme } from '@tanstack/cms-core'

export function CustomBanner() {
  const { name, tagline, variant, tokens } = getTheme()
  return (
    <div style={{ background: tokens['accent-soft'], color: tokens.heading }}>
      <strong>{name}</strong> ({variant}) — {tagline}
    </div>
  )
}
```

## Next Steps

- [On-Page Visual & AI Editor](../agents/on-page-editor) - Learn how on-page editing adapts to themed pages and posts
- [From Astro Starlight](../migration/from-astro-starlight) - See how the `docs` variant renders migrated Starlight sites
- [From WordPress](../migration/from-wordpress) - See how the `blog` variant skins migrated WordPress sites
