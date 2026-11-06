---
'@tanstack/cms-core': minor
---

Hooks are the pre-commit consultation ("anything we should know before we go
in?"); events are the post-commit announcement. The API now says so.

**Breaking:** the legacy collection hook aliases are removed. Rename them:

| Removed          | Use            |
| ---------------- | -------------- |
| `beforeValidate` | `preValidate`  |
| `beforeChange`   | `postValidate` |
| `beforeDelete`   | `preDelete`    |
| `afterRead`      | `postRead`     |

**Deprecated:** the synchronous post-commit hooks `afterChange` and
`afterDelete`. They still run, but will be removed before 1.0. Move the work to
a durable `defineEventHandler` in `defineCms({ eventHandlers })`, on
`document.created` / `document.updated` (for `afterChange`) or
`document.deleted` (for `afterDelete`).

Outside production (`NODE_ENV !== 'production'`), a hook that takes longer
than the documented 50ms guideline logs a warning once per collection and
stage per process.
