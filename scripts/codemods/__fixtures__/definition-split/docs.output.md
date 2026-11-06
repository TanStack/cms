# Plugins

```ts
import { definePlugin, definePluginDefinition } from '@tanstack/cms-core'

export const analytics = definePlugin({
  definition: definePluginDefinition({
    name: 'analytics',
    collections: [pageview],
  }),
  runtime: {
    ops: [topPages],
  },
})
```

Configs in docs aren't split; only `cms.config.*` files are:

```ts
export const cms = defineCms({ collections: [post], blockTypes: [] })
```
