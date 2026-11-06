# Saving from a component

```ts
import { save } from '@tanstack/cms-api/start'

await save({ data: { collection: 'post', id: 'hello', create: true, doc: {} } })
await save({ data: { collection: 'post', id: 'hello', doc: { title: 'Hi' } } })
```

```bash
curl -X POST /api/cms/v1/ops/saveDoc
```
