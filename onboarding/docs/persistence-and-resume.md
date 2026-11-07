# Persistence & resume

**Core ships no storage.** It reports lifecycle moments; the app persists
wherever it likes (server, `sessionStorage`, elsewhere). Persistence is entirely
machine options — there is no flow-level `persistence` setting and no adapter.

## The hooks

```ts
const machine = createOnboardingMachine(flow, {
  initialSnapshot: loadSnapshot(),          // resume (read once, at construction)
  onSave: (snapshot) => store(snapshot),    // coalesced — one call per microtask burst
  onCancel: (snapshot) => discard(snapshot),// fired once by machine.cancel()
  onComplete: (values) => markDone(values), // fired once the completion gate passes
})
```

- `onSave(snapshot)` — fired whenever the persistable snapshot changes,
  **coalesced** via microtask batching: a burst of synchronous changes produces
  one call with the latest snapshot. No call fires after `cancel()`.
- `onCancel(snapshot)` — fired once by `machine.cancel()` with the final
  snapshot; `cancel()` marks the flow `cancelled` and stops further saves
  (idempotent). This is the one cancel verb — `reset()` is start-over.
- `initialSnapshot` — the app fetches a snapshot however it likes and hands it
  in at construction. It **supersedes `initialValues`**.

## Snapshot version

`PersistSnapshot` carries a `version` (`PERSIST_SNAPSHOT_VERSION`, currently 1).
On restore, a snapshot whose `version` does not match the current one is
**discarded** — with a dev warning — rather than merged. Snapshots are
same-shape resume, **not** a migration mechanism; bump the version when you
change the stored shape.

## Redaction

The snapshot excludes the **non-persisted set**: `inputType: 'password'` fields
and any field with `persist: false`. The same set is redacted from
`getFlowState()`, so secrets reach neither app storage nor the model. (Only the
field *values* are stripped — a persisted chat transcript is kept verbatim; see
[Conversation & AI](./conversation-and-ai.md).)

## App-owned storage (demo pattern)

```ts
const KEY = 'onboarding:demo-entertainment'

function loadSnapshot() {
  const raw = sessionStorage.getItem(KEY)
  return raw ? (JSON.parse(raw) as PersistSnapshot) : null
}

useOnboarding(flow, {
  initialSnapshot: loadSnapshot(),
  onSave: (s) => sessionStorage.setItem(KEY, JSON.stringify(s)),
})
```

See `apps/demo/src/entertainment-wizard.tsx` for the live version.

## Completion: a reference pattern, not a helper

Whether onboarding has been completed is an app concern — core ships no
completion-flag helpers. Record it in `onComplete` and read it back where the
app decides:

```ts
onComplete: async (values) => {
  await api.saveProfile(values)
  localStorage.setItem('onboarded:signup', '1')   // app's own flag
}
// elsewhere: if (localStorage.getItem('onboarded:signup')) skipOnboarding()
```
