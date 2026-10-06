---
title: The widget model
description: How widgets are described, composed, and rendered.
sidebar:
  order: 1
  label: Widgets
---

A **widget** is a plain object with a `kind` and some options. The toolkit keeps
no hidden state — what you pass in is what you get out.

## Anatomy of a widget

Every widget has three parts:

1. A **kind** — the string that selects the renderer.
2. **Options** — kind-specific data.
3. Optional **children** — other widgets, for composition.

```ts
const panel = {
  kind: 'panel',
  title: 'Stats',
  children: [
    { kind: 'counter', start: 0 },
    { kind: 'gauge', value: 0.5 },
  ],
}
```

## Composition

Widgets nest. A `panel` renders its `children` in order, so you build complex
UIs by *composing* small widgets rather than configuring one big one. This is
the same idea as the block model in a CMS: small typed pieces, ordered.

| Widget   | Purpose                      | Composable |
| -------- | ---------------------------- | ---------- |
| `panel`  | Groups child widgets         | yes        |
| `counter`| A number you can increment   | no         |
| `gauge`  | A 0–1 progress indicator     | no         |

## Styling

Widgets are unstyled by default. See [theming](/guides/theming/) for how to
apply a theme — note that page is a **draft** and won't appear in a production
build.
