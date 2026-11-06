# Saving from a component

```ts
import { createDoc, saveDoc } from '@tanstack/cms-api/start'

await createDoc({ data: { collection: 'post', id: 'hello' } })
await saveDoc({ data: { collection: 'post', id: 'hello', doc: { title: 'Hi' } } })
```

```bash
curl -X POST /api/cms/v1/ops/saveDoc
```
