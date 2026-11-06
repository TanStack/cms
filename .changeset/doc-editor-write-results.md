---
'@tanstack/cms-core': minor
---

`createDocEditorStore` speaks `save` and `act`. Its state gains:

- `baseline`, the stored document that `doc` is edited from;
- `writeState`;
- `availableActions`.

Options gain `baseline`, `state` and `availableActions`. `state` sets the default `baseRevision` and `pendingVersion`.

`transport.save` receives `patch`, the changed top-level fields (or the whole document while nothing is stored). When the result carries `state`:

- its `doc` becomes the baseline, keeping edits made while the save was in flight;
- its versions are the next save's;
- the status follows from the change set.

New store methods:

- `act(action, input?)` runs one of the document's actions through `transport.act` with the open change set's version, and adopts the result.
- `change(doc)` replaces the doc with an edit.
- `transport.load` fetches the document with its state, and `reloadLatest` and `discardDraft` prefer it to `reload`, which is now optional.

`DocEditorError.action` names the action that failed. `docPatch(baseline, doc)` is exported from core. Existing transports work unchanged.
