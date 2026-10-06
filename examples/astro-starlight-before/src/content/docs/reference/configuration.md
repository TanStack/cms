---
title: Configuration reference
description: Every option you can pass to render().
sidebar:
  order: 1
---

`render(tree, options)` accepts a single options object. Every field is
optional.

## Options

| Option    | Type                 | Default     | Description                              |
| --------- | -------------------- | ----------- | ---------------------------------------- |
| `theme`   | `Record<string,any>` | `{}`        | Design tokens applied to the whole tree. |
| `target`  | `Element`            | `#app`      | Where to mount.                          |
| `hydrate` | `boolean`            | `true`      | Attach event handlers after render.      |

## Example

```ts
render(tree, {
  theme: { accent: 'indigo' },
  target: document.querySelector('#root'),
  hydrate: false,
})
```

Fields not listed here are reserved. Passing an unknown option is a no-op today
but may warn in a future major.
