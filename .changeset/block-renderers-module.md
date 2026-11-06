---
'@tanstack/cms-core': minor
'@tanstack/cms-ui-react': minor
---

**Breaking:** block renderers move out of `blockTypes`. `BlockType.component`
is removed, so a block type is data only (`type`, `label`, `fields`) and the
config never imports React. `defineBlock`, `defineCms`, and plugins throw when a
block type still has a `component`, naming where it goes.

Export the components from a renderers module with `defineRenderers()` (from
`@tanstack/cms-ui-react` or `/site`) and name its path, relative to the routes
directory, in `createRoutes(definition, { renderers })`. The CMS's own routes
(public pages, preview, on-page editor) render blocks with it; the
`tanstackCms()` Vite plugin hands it to them, so `vite.config.ts` passes a path
and never loads React. In your own routes, pass the same object to
`BlocksView`, `BlockView`, or `InteractiveDocument` as the new `renderers` prop.
A block's renderer is the prop's, then the module's, then a built-in, then the
generic field view; an app renderer can replace a built-in.

```tsx
// src/cms.renderers.tsx
import { defineRenderers } from '@tanstack/cms-ui-react/site'
export const renderers = defineRenderers({ blocks: { quote: Quote } })

// vite.config.ts
createRoutes(definition, { renderers: '../cms.renderers.tsx' })
```
