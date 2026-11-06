# Reading posts

```ts
import { publicContext, queryDocumentsAs } from '@tanstack/cms-core/server'

const { items } = await queryDocumentsAs(publicContext(), {
  collection: 'post',
  limit: 10,
})
```

- In a list item:

  ```ts
  import { publicContext, readDocumentAs } from '@tanstack/cms-core/server'

  const post = await readDocumentAs(publicContext(), 'post', 'hello')
  ```
