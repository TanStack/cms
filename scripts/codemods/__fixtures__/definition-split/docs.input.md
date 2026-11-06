# Plugins

```ts
import { definePlugin } from '@tanstack/cms-core'

export const analytics = definePlugin({
  name: 'analytics',
  collections: [pageview],
  ops: [topPages],
})
```

Configs in docs aren't split; only `cms.config.*` files are:

```ts
export const cms = defineCms({ collections: [post], blockTypes: [] })
```
