# Purging a CDN

```ts
export default defineCms({
  collections: [post],
  webhooks: [{ url: process.env.PURGE_URL!, events: ['document.published', 'document.deleted'] }],
})
```
