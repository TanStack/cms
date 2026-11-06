---
'@tanstack/cms-api': minor
---

`getDocEditorMeta` also returns `state` and `availableActions`, with the same shapes `save` returns, for the caller. An editor can then show where a document stands and the actions it offers before the first save.
