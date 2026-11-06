/**
 * Framework-agnostic document-editor state machine for `@tanstack/cms-core`.
 *
 * Tracks the baseline (the stored document a save is a patch against), dirty
 * state, save (with optimistic concurrency), staged/draft status, conflict
 * handling, strategy actions, and reload flows. All server calls and the
 * post-mutation "settle" step (e.g. `router.invalidate()`) are injected via
 * `DocEditorTransport` and `onSettled`, keeping this module free of React,
 * router, and transport dependencies.
 *
 * Field state and validation belong to the form that renders the document
 * (`DocForm` in `@tanstack/cms-ui-react`): it reads `doc` and `baseline` from
 * here and writes edits back with `change`.
 *
 * Usage mirrors `createCmsAuthStore`: create once, read state reactively via
 * `@tanstack/react-store`'s `useStore(ed.store, selector)`, or subscribe via
 * the Svelte-compatible `ed.subscribe(run)`.
 */

import { Store } from '@tanstack/store'
import type { ActionDescriptor } from '../document-state'
import type { WriteState } from '../ops'
import type { Doc, JsonValue } from '../schema'

// ─── Public types ─────────────────────────────────────────────────────────────

export type DocEditorStatus = 'idle' | 'saved' | 'staged' | 'draft'

export interface DocEditorSaveArgs {
  /** The whole document being saved. */
  doc: Doc
  /**
   * What `save` sends: the top-level fields that differ from the baseline,
   * or the whole document while nothing is stored yet.
   */
  patch: Doc
  expectedRevision?: number
  expectedPendingVersion?: number
  publish?: boolean
}

/**
 * What a save returns. With `state`, as `save` returns it, `doc` becomes the
 * baseline and `state` sets the versions the next save sends; the legacy
 * `staged` / `draft` flags are then ignored.
 */
export interface DocEditorSaveResult {
  doc: Doc
  staged?: boolean
  draft?: boolean
  state?: WriteState
  availableActions?: ReadonlyArray<ActionDescriptor>
}

/** The document with where it stands, as the editor loads it. */
export interface DocEditorSnapshot {
  doc: Doc
  state?: WriteState
  availableActions?: ReadonlyArray<ActionDescriptor>
}

export interface DocEditorActArgs {
  action: string
  publishAt?: string | null
  reason?: string
  /** The open change set's version the editor loaded. */
  expectedVersion?: number
}

/** What `act` returns: `doc` is `null` once the document is gone. */
export interface DocEditorActResult {
  doc: Doc | null
  state: WriteState
  availableActions: ReadonlyArray<ActionDescriptor>
}

/**
 * Injected transport.  Implementations wrap cms-api server functions; the store
 * stays framework/transport agnostic.
 */
export interface DocEditorTransport {
  save: (args: DocEditorSaveArgs) => Promise<DocEditorSaveResult>
  /** Fetch the latest stored doc with its state. Preferred over `reload`. */
  load?: () => Promise<DocEditorSnapshot>
  /** Fetch the latest stored doc (already normalized by the caller if needed). */
  reload?: () => Promise<Doc>
  /** Run one of the document's `availableActions` (`act`). */
  act?: (args: DocEditorActArgs) => Promise<DocEditorActResult>
  discardDraft?: () => Promise<void>
}

export interface DocEditorError {
  cause: unknown
  /** Which action failed, so the UI can show the right recovery affordance. */
  publish?: boolean
  /** Set when `act` failed: the action it ran. An overwrite can't retry it. */
  action?: string
  /**
   * Optional i18n key for the fallback error message.  When set, the UI should
   * use this key instead of the default `editor.saveFailed` to match the
   * specific action that failed (e.g. `agent.failed`, `editor.discardFailed`,
   * `editor.previewLinkFailed`).
   */
  fallbackKey?: string
}

export interface DocEditorState {
  doc: Doc
  /** The stored document `doc` is edited from; saves send the difference. */
  baseline: Doc
  status: DocEditorStatus
  busy: boolean
  error: DocEditorError | null
  baseRevision: number | undefined
  pendingVersion: number | undefined
  /** Where the document stands, from the last load, save or action. */
  writeState: WriteState | null
  /** What the editor's user can do next, from the document's strategy. */
  availableActions: ReadonlyArray<ActionDescriptor>
  /** JSON snapshot of the last clean (loaded/saved) doc. */
  cleanJson: string
}

export interface CreateDocEditorOptions {
  initialDoc: Doc
  /** The stored document `initialDoc` edits. Default: `initialDoc`. */
  baseline?: Doc
  /** Default: `state.revision`. */
  baseRevision?: number
  /** Default: `state.changeSet.version`, or 0 with `state` and no change set. */
  pendingVersion?: number
  /** Where the document stands when the editor opens (`documentWriteState`). */
  state?: WriteState
  availableActions?: ReadonlyArray<ActionDescriptor>
  transport: DocEditorTransport
  /** Normalize a document from the server (e.g. merge emptyDoc defaults). */
  normalize?: (doc: Doc) => Doc
  /**
   * Called after a successful mutation (e.g. `router.invalidate()`).  For
   * `save` and `act` it runs AFTER the write; for `reloadLatest`/`discardDraft`
   * it runs BEFORE the refetch (matching the current editor's ordering).
   */
  onSettled?: () => Promise<void> | void
}

export interface DocEditorStore {
  /** Underlying `@tanstack/store` for selector-based consumers. */
  readonly store: Store<DocEditorState>
  /** Read the current state synchronously. */
  getState: () => DocEditorState
  /** Standard Svelte-compatible store subscription. Calls `run` immediately and on change. */
  subscribe: (run: (s: DocEditorState) => void) => () => void
  /** True when the editor doc differs from the last clean snapshot. */
  isDirty: () => boolean
  /** Merge a single field value into the doc and reset status to 'idle'. */
  setField: (name: string, value: JsonValue) => void
  /** Replace the doc with an edited one (e.g. a form's values) and reset status to 'idle'. */
  change: (next: Doc) => void
  /** Replace or functionally update the entire doc. Does NOT reset status. */
  setDoc: (next: Doc | ((d: Doc) => Doc)) => void
  /** Update the clean JSON snapshot and the baseline (default: current state.doc). */
  markClean: (doc?: Doc) => void
  /** Sync the latest pendingVersion from the loader (call from useEffect). */
  setPendingVersion: (v: number | undefined) => void
  /** Update baseRevision (rarely needed directly). */
  setBaseRevision: (v: number | undefined) => void
  /** Clear the current error. */
  clearError: () => void
  /**
   * Save the current doc.  `overwrite` drops both OCC checks after a conflict.
   * `patch` is what to send; default: `docPatch(baseline, doc)`. Nothing
   * stored yet (by `state`) sends the whole doc.
   */
  save: (opts?: {
    publish?: boolean
    overwrite?: boolean
    patch?: Doc
  }) => Promise<void>
  /**
   * Run one of `availableActions` through `transport.act`. The result
   * replaces the doc and the baseline, as `discardDraft` does. Resolves
   * `null` when it failed (see `error`).
   */
  act: (
    action: string,
    input?: { publishAt?: string | null; reason?: string },
  ) => Promise<DocEditorActResult | null>
  /** Invalidate the router then refetch the doc; replaces the editor state with fresh data. */
  reloadLatest: () => Promise<void>
  /** Discard the pending draft, invalidate, then reload. */
  discardDraft: () => Promise<void>
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const json = (v: JsonValue | undefined) => JSON.stringify(v ?? null)

/**
 * The top-level fields of `doc` whose values differ from `baseline`, compared
 * as JSON. A field missing from `doc` is `null` in the patch, which `save`
 * clears.
 */
export function docPatch(baseline: Doc, doc: Doc): Doc {
  const patch: Doc = {}
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(doc)])) {
    if (json(doc[key]) !== json(baseline[key])) patch[key] = doc[key] ?? null
  }
  return patch
}

/** Whether `state` says anything is stored: a live row or an open change set. */
function isStored(state: WriteState | null): boolean {
  return !state || state.revision > 0 || state.changeSet !== null
}

/**
 * What a save did, from the state before and after it: nothing open is
 * live; an open draft is a draft; a change set the save left untouched is
 * someone else's, so the save went live; otherwise it waits for review.
 */
function savedStatus(
  before: WriteState | null,
  after: WriteState,
): Exclude<DocEditorStatus, 'idle'> {
  const cs = after.changeSet
  if (!cs) return 'saved'
  if (cs.source === 'draft') return 'draft'
  const prev = before?.changeSet
  if (prev && prev.id === cs.id && prev.version === cs.version) return 'saved'
  return 'staged'
}

// ─── Implementation ────────────────────────────────────────────────────────────

export function createDocEditorStore(
  options: CreateDocEditorOptions,
): DocEditorStore {
  const { transport, normalize: normalizeOption, onSettled } = options
  const normalize = (doc: Doc) => (normalizeOption ? normalizeOption(doc) : doc)

  const baseline = options.baseline ?? options.initialDoc
  const state = options.state ?? null

  const store = new Store<DocEditorState>({
    doc: options.initialDoc,
    baseline,
    status: 'idle',
    busy: false,
    error: null,
    baseRevision: options.baseRevision ?? state?.revision,
    pendingVersion:
      options.pendingVersion ??
      (state ? (state.changeSet?.version ?? 0) : undefined),
    writeState: state,
    availableActions: options.availableActions ?? [],
    cleanJson: JSON.stringify(options.initialDoc),
  })

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function patch(update: Partial<DocEditorState>) {
    store.setState((s) => ({ ...s, ...update }))
  }

  function markCleanSnapshot(doc?: Doc) {
    const target = doc ?? store.state.doc
    patch({ cleanJson: JSON.stringify(target), baseline: target })
  }

  /** The versions and actions a result's `state` carries. */
  function fromWriteState(
    next: WriteState,
    actions: ReadonlyArray<ActionDescriptor> | undefined,
  ): Partial<DocEditorState> {
    return {
      writeState: next,
      availableActions: actions ?? [],
      baseRevision: next.revision,
      pendingVersion: next.changeSet?.version ?? 0,
    }
  }

  /** Replace the doc and baseline with a stored snapshot. */
  function adopt(snapshot: DocEditorSnapshot) {
    const next = normalize(snapshot.doc)
    store.setState((s) => ({
      ...s,
      doc: next,
      baseline: next,
      cleanJson: JSON.stringify(next),
      status: 'idle',
      ...(snapshot.state
        ? fromWriteState(snapshot.state, snapshot.availableActions)
        : {
            baseRevision:
              typeof snapshot.doc._revision === 'number'
                ? snapshot.doc._revision
                : undefined,
          }),
    }))
  }

  async function fetchLatest(): Promise<DocEditorSnapshot> {
    if (transport.load) return transport.load()
    if (transport.reload) return { doc: await transport.reload() }
    throw new Error('The editor transport has neither `load` nor `reload`.')
  }

  // ─── Public methods ───────────────────────────────────────────────────────

  function getState(): DocEditorState {
    return store.state
  }

  function subscribe(run: (s: DocEditorState) => void): () => void {
    run(store.state)
    const sub = store.subscribe(() => run(store.state))
    return () => sub.unsubscribe()
  }

  function isDirty(): boolean {
    const s = store.state
    return JSON.stringify(s.doc) !== s.cleanJson
  }

  function setField(name: string, value: JsonValue): void {
    store.setState((s) => ({
      ...s,
      doc: { ...s.doc, [name]: value },
      status: 'idle',
    }))
  }

  function change(next: Doc): void {
    store.setState((s) => ({ ...s, doc: next, status: 'idle' }))
  }

  function setDoc(next: Doc | ((d: Doc) => Doc)): void {
    store.setState((s) => ({
      ...s,
      doc: typeof next === 'function' ? next(s.doc) : next,
    }))
  }

  function markClean(doc?: Doc): void {
    markCleanSnapshot(doc)
  }

  function setPendingVersion(v: number | undefined): void {
    patch({ pendingVersion: v })
  }

  function setBaseRevision(v: number | undefined): void {
    patch({ baseRevision: v })
  }

  function clearError(): void {
    patch({ error: null })
  }

  async function save(
    opts: { publish?: boolean; overwrite?: boolean; patch?: Doc } = {},
  ): Promise<void> {
    const { publish, overwrite } = opts
    patch({ busy: true, error: null })

    try {
      const s = store.state
      const submitted = s.doc
      const result = await transport.save({
        doc: submitted,
        patch: isStored(s.writeState)
          ? (opts.patch ?? docPatch(s.baseline, submitted))
          : submitted,
        expectedRevision: overwrite ? undefined : s.baseRevision,
        expectedPendingVersion: overwrite ? undefined : s.pendingVersion,
        publish,
      })

      const after = result.state
      if (after) {
        const next = normalize(result.doc)
        store.setState((cur) => ({
          ...cur,
          // Edits made while the save was in flight stay in the editor.
          doc: cur.doc === submitted ? next : cur.doc,
          baseline: next,
          cleanJson: JSON.stringify(next),
          status: savedStatus(s.writeState, after),
          ...fromWriteState(after, result.availableActions),
        }))
      } else {
        if (result.staged) {
          patch({ status: 'staged' })
        } else if ('draft' in result && result.draft) {
          patch({ status: 'draft' })
        } else {
          const updates: Partial<DocEditorState> = { status: 'saved' }
          if (typeof result.doc._revision === 'number') {
            updates.baseRevision = result.doc._revision
          }
          patch(updates)
        }
        markCleanSnapshot(submitted)
      }
      await onSettled?.()
    } catch (e) {
      patch({ error: { cause: e, publish } })
    } finally {
      patch({ busy: false })
    }
  }

  async function act(
    action: string,
    input: { publishAt?: string | null; reason?: string } = {},
  ): Promise<DocEditorActResult | null> {
    if (!transport.act) throw new Error('The editor transport has no `act`.')
    patch({ busy: true, error: null })
    try {
      const result = await transport.act({
        action,
        ...input,
        expectedVersion: store.state.pendingVersion,
      })
      if (result.doc) {
        adopt({ ...result, doc: result.doc })
      } else {
        patch(fromWriteState(result.state, result.availableActions))
      }
      await onSettled?.()
      return result
    } catch (e) {
      patch({ error: { cause: e, action } })
      return null
    } finally {
      patch({ busy: false })
    }
  }

  async function reloadLatest(): Promise<void> {
    patch({ busy: true, error: null })
    try {
      await onSettled?.()
      adopt(await fetchLatest())
    } catch (e) {
      patch({ error: { cause: e } })
    } finally {
      patch({ busy: false })
    }
  }

  async function discardDraft(): Promise<void> {
    patch({ busy: true, error: null })
    try {
      await transport.discardDraft?.()
      await onSettled?.()
      adopt(await fetchLatest())
    } catch (e) {
      patch({ error: { cause: e } })
    } finally {
      patch({ busy: false })
    }
  }

  return {
    store,
    getState,
    subscribe,
    isDirty,
    setField,
    change,
    setDoc,
    markClean,
    setPendingVersion,
    setBaseRevision,
    clearError,
    save,
    act,
    reloadLatest,
    discardDraft,
  }
}
