# Reading posts

```ts
import { publicContext, listAs } from '@tanstack/cms-core/server'

const { items } = await listAs(publicContext(), {
  collection: 'post',
  limit: 10,
  populate: false,
})
```

- In a list item:

  ```ts
  import { publicContext, getAs } from '@tanstack/cms-core/server'

  const post = (await getAs(publicContext(), { collection: 'post', id: 'hello', populate: false }))?.doc ?? null
  ```
