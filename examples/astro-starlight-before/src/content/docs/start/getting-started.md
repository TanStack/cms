---
title: Getting started
description: Install Acme Widgets and render your first widget.
sidebar:
  order: 1
---

Acme Widgets is a tiny toolkit. You install one package, describe a widget, and
render it. This page gets you from nothing to a running widget.

## Install

Add the package with your favourite package manager:

```bash
npm install @acme/widgets
```

## Your first widget

Describe a widget as plain data and hand it to `render`:

```ts
import { render } from '@acme/widgets'

render({ kind: 'counter', start: 0 })
```

That's it — you should see a counter. Next, read the
[widgets guide](/guides/widgets/) to learn the full widget model.
