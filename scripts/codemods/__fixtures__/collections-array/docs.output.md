# Collections

Register collections in `src/cms.config.ts`:

```ts title="src/cms.config.ts"
import { defineCms, defineCollection } from '@tanstack/cms-core'

const post = defineCollection({ name: 'post', label: 'Posts', fields: [] })

export const cms = defineCms({
  collections: [post],
  blockTypes: [],
})
```

1. Add a page collection:

   ```ts
   defineCms({
     collections: [
       post,
       defineCollection({ name: 'page', label: 'Pages', fields: [] }),
     ],
     blockTypes: [],
   })
   ```

```bash
pnpm dev
```
