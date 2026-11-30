# @tanstack/cms-compat-wp

WordPress-compatibility features for TanStack CMS, for teams migrating off
WordPress. It composes the [`@tanstack/cms-migrate-wp`](../cms-migrate-wp) engine
and adds in-admin screens through the plugin seams, so nothing in the CMS core
changes.

## Install

```bash
npm install @tanstack/cms-compat-wp @tanstack/cms-migrate-wp
```

## Use

The plugin contributes an admin route (which belongs in the definition) and a
server op (which belongs in the runtime). Build the definition once, register it,
then wrap that _same object_ into the runtime plugin. Import the definition from
the `/definition` subpath so it stays load-safe in the Vite config:

```ts
// src/cms.definition.ts
import { defineCmsDefinition } from '@tanstack/cms-core'
import { createCompatWpDefinition } from '@tanstack/cms-compat-wp/definition'

// Enable the WP-shaped collections you want alongside the import wizard.
export const wp = createCompatWpDefinition({
  comments: true,
  forms: true,
  taxonomy: true,
})

export const definition = defineCmsDefinition({
  collections: [/* … */],
  admin: { basePath: '/cms' },
  plugins: [wp],
})
```

```ts
// src/cms.config.ts
import { defineCms } from '@tanstack/cms-core'
import { createCompatWpPlugin } from '@tanstack/cms-compat-wp'
import { definition, wp } from './cms.definition'

export const cms = defineCms(definition, {
  plugins: [createCompatWpPlugin(wp)],
})
```

## What you get

- **Import wizard** at `/<admin>/wp-import`: paste a WXR export, or point at a
  live WordPress site URL, and preview what the import would produce — the
  inferred collections, the document count per collection, the redirects
  generated from old permalinks, and the WordPress plugins detected on the
  source. A dry run over the migration engine; it writes nothing. Gated on
  `settings.manage`.
- **Public comments** (`comments: true`): a `wp_comments` collection and two
  ops — `compatWpSubmitComment` (public; a visitor comment lands `pending`) and
  `compatWpModerateComment` (`settings.manage`; approve / unapprove / spam /
  trash). Moderate from the content list or the op.
- **Form submissions** (`forms: true`): a `wp_form_submissions` collection (the
  Contact Form 7 + Flamingo pattern) and `compatWpSubmitForm` (public). The
  entries inbox is the content list, filtered to the collection.
- **Taxonomy terms** (`taxonomy: true`): a hierarchical `wp_terms` collection
  (categories/tags with a usage `count`).
- **Apply redirects**: `compatWpApplyRedirects` (`settings.manage`) compiles a
  source's old-permalink redirects and writes them into the redirects
  collection (pairs with core's `redirectsCollection()`).

Each feature is off by default; enable the ones you need. Every submit/moderate
op writes through the core store, so entries are normal documents with a
`status` field — moderation needs no special screen.
