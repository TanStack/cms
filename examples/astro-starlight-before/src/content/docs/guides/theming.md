---
title: Theming widgets
description: Apply a theme to the whole widget tree.
draft: true
sidebar:
  order: 2
  label: Theming (draft)
---

This page is a **draft** (`draft: true` in frontmatter). Starlight hides drafts
from production builds; the migration maps `draft: true` to `published: false`
so the same page lands in the CMS as an unpublished document.

## Themes

A theme is a map of tokens. Pass it once at the root and every widget inherits
it:

```ts
render(tree, { theme: { accent: 'indigo', radius: 8 } })
```

More tokens are coming. This page is a placeholder while the theming API
settles.
