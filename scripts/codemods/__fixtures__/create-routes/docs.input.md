# Routes

Mount the CMS:

```ts title="vite.config.ts"
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

export default defineConfig({
  plugins: [tanstackStart({ router: { virtualRouteConfig: cmsVirtualRoutes() } })],
})
```

Replace a route:

```ts
cmsVirtualRoutes({ routes: { post: './my-post.tsx' }, include: { api: false } })
```

1. Add your pages:

   ```ts
   virtualRouteConfig: cmsVirtualRoutes({
     children: [route('/pricing', './pricing.tsx')],
   })
   ```
