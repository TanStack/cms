# Reading

```ts
import { publicContext, queryDocumentsAs } from '@tanstack/cms-core/server'

const posts = await queryDocumentsAs(publicContext(), { collection: 'post' })
```

A snippet without its import is left alone:

```ts
const posts = await queryDocuments({ collection: 'post', publishedOnly: true })
```
