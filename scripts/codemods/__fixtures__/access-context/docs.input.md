# Reading

```ts
import { queryDocuments } from '@tanstack/cms-core/server'

const posts = await queryDocuments({ collection: 'post', publishedOnly: true })
```

A snippet without its import is left alone:

```ts
const posts = await queryDocuments({ collection: 'post', publishedOnly: true })
```
