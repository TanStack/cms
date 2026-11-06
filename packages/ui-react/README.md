# @tanstack/cms-ui-react

The React UI for TanStack CMS: admin routes (content list, editor, agent,
review queue), public routes (home, pages, posts), the block renderer, and
the on-page editor. It mounts into any TanStack Start app.

```bash
pnpm add @tanstack/cms-ui-react @tanstack/cms-api @tanstack/cms-core
```

## Setup

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './src/cms.definition'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } }),
  ],
})
```

- `tanstackCms()` makes the app's Start compiler process the CMS packages, which ship server functions and route files.
- `createRoutes(definition, spec?)` mounts the CMS routes from this package; the admin base path and plugin routes come from the definition. Your own `src/routes` stay free for app routes. Each surface (`public`, `admin`, `api`) takes `true`, `false`, a list of route keys, or `{ key: false | './file.tsx' }`: `createRoutes(definition, { public: false })` mounts only the admin and API routes. To attach your own routes, pass `custom: […]`.

### Admin base path and route overrides

```ts
// vite.config.ts
createRoutes(definition, {
  public: { index: './home.tsx', notFound: false },
})

// cms.config.ts — the same prefix, so admin links resolve at runtime
export const cms = defineCms({ admin: { basePath: '/admin' }, … })
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms // types `adminPath()` links against the prefixed routes
  }
}
```

Route keys: `index`, `page`, `post`, `sitemap`, `robots`, `notFound`,
`content`, `edit`, `agent`, `review`, `settings`, `apiWebMcp`, `apiV1`,
`apiMcp`, `apiMedia`, `apiMediaFile`. A replacement file must call
`createFileRoute` for the same path. With a base path, the admin route files
are copied (with the prefixed path) into this package's `.generated/`
directory when the Vite config loads.

### Admin translations

```ts
defineCms({
  admin: {
    locale: 'de', // dates and numbers in list views
    messages: {
      'nav.content': 'Inhalte',
      'content.selected': '{count} ausgewählt',
    },
  },
})
```

`defaultAdminMessages` lists every message id with its English default.

The route stylesheet (`@tanstack/cms-ui-react/styles.css`, Tailwind v4) is
loaded by the CMS root route. Theme it with design tokens via `defineCms({ theme })`.

## Routes

| Path                                                    | Purpose                                                                      |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/`, `/p/$id`, `/post/$id`                              | Public site (layout variants: `default`, `docs`, `blog`)                     |
| `/content`                                              | Content list: sortable columns, column picker, bulk publish/unpublish/delete |
| `/edit/$collection/$id`                                 | Document editor (revisions, schedule, translations, media library)           |
| `/agent`                                                | Conversational content agent                                                 |
| `/review`                                               | Review queue for staged (agent) changes                                      |
| `/settings`                                             | API keys and settings (admins)                                               |
| `/sitemap.xml`, `/robots.txt`, `/$`                     | SEO routes and the redirect-following catch-all                              |
| `/api/cms/v1/*`, `/api/cms`, `/api/mcp`, `/api/media/*` | API routes, delegated to `@tanstack/cms-api`                                 |

Admin paths move under `adminBasePath` when set. Collections set list defaults
with `admin: { columns: ['author', 'category'], defaultSort: { field: 'title' } }`.

## `@tanstack/cms-ui-react/site`

Building blocks for public site routes:

- **Layout shells**: `SiteShell` (site header, page navigation, auth header control, footer) and `DocsLayout` (sidebar tree + article layout for `docs` sites).
- **Block rendering**: `BlocksView` and `BlockView`.
- **On-page visual & AI editors**: `InteractiveDocument` (dispatches by collection schema), `InteractivePageContent`, and `InteractivePostContent` (plus `unstable_*` aliases).

```tsx
import {
  BlocksView,
  DocsLayout,
  InteractiveDocument,
  InteractivePageContent,
  InteractivePostContent,
  SiteShell,
} from '@tanstack/cms-ui-react/site'
```

## License

MIT
