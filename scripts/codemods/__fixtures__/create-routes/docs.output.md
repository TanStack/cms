# Routes

Mount the CMS:

```ts title="vite.config.ts"
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { definition } from './src/cms.definition'

export default defineConfig({
  plugins: [tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } })],
})
```

Replace a route:

```ts
createRoutes(definition, { public: { post: './my-post.tsx' }, api: false })
```

1. Add your pages:

   ```ts
   virtualRouteConfig: createRoutes(definition, {
     custom: [route('/pricing', './pricing.tsx')],
   })
   ```
