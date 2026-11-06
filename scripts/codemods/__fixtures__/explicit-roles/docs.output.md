# Posts

```ts
const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  bodyField: 'body',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'body', label: 'Body', type: 'markdown' },
  ],
})
```
