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
then wrap that *same object* into the runtime plugin. Import the definition from
the `/definition` subpath so it stays load-safe in the Vite config:

```ts
// src/cms.definition.ts
import { defineCmsDefinition } from '@tanstack/cms-core'
import { createCompatWpDefinition } from '@tanstack/cms-compat-wp/definition'

export const wp = createCompatWpDefinition()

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

export const cms = defineCms(definition, { plugins: [createCompatWpPlugin(wp)] })
```

## What you get

- **Import wizard** at `/<admin>/wp-import`: paste a WXR export, or point at a
  live WordPress site URL, and preview what the import would produce — the
  inferred collections, the document count per collection, the redirects
  generated from old permalinks, and the WordPress plugins detected on the
  source. The preview is a dry run over the migration engine; it writes nothing.

The wizard and its op are gated on `settings.manage`.

## Roadmap

Built on the same seams (`collections`, `adminNav`, `adminRoutes`, `ops`,
`eventHandlers`), still to come: a forms + entries inbox, public comments with
moderation, and a taxonomy manager.
