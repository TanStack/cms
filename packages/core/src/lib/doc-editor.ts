/**
 * Framework-agnostic document-editor state machine for `@tanstack/cms-core`.
 *
 * Tracks dirty state, save (with optimistic-concurrency), staged/draft status,
 * conflict handling, and reload/discard-draft flows.  All server calls and the
 * post-mutation "settle" step (e.g. `router.invalidate()`) are injected via
 * `DocEditorTransport` and `onSettled`, keeping this module free of React,
 * router, and transport dependencies.
 *
 * Usage mirrors `createCmsAuthStore`: create once, read state reactively via
 * `@tanstack/react-store`'s `useStore(ed.store, selector)`, or subscribe via
 * the Svelte-compatible `ed.subscribe(run)`.
 */

import { Store } from '@tanstack/store'
import type { Doc, JsonValue } from '../schema'

// ─── Public types ─────────────────────────────────────────────────────────────

export type DocEditorStatus = 'idle' | 'saved' | 'staged' | 'draft'

export interface DocEditorSaveArgs {
  doc: Doc
  expectedRevision?: number
  expectedPendingVersion?: number
  publish?: boolean
}

export interface DocEditorSaveResult {
  doc: Doc
  staged?: boolean
  draft?: boolean
}

/**
 * Injected transport.  Implementations wrap cms-api server functions; the store
 * stays framework/transport agnostic.
 */
export interface DocEditorTransport {
  save: (args: DocEditorSaveArgs) => Promise<DocEditorSaveResult>
  /** Fetch the latest stored doc (already normalized by the caller if needed). */
  reload: () => Promise<Doc>
  discardDraft?: () => Promise<void>
}

export interface DocEditorError {
  cause: unknown
  /** Which action failed, so the UI can show the right recovery affordance. */
  publish?: boolean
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
  status: DocEditorStatus
  busy: boolean
  error: DocEditorError | null
  baseRevision: number | undefined
  pendingVersion: number | undefined
  /** JSON snapshot of the last clean (loaded/saved) doc. */
  cleanJson: string
}

export interface CreateDocEditorOptions {
  initialDoc: Doc
  baseRevision?: number
  pendingVersion?: number
  transport: DocEditorTransport
  /** Normalize a freshly-reloaded doc (e.g. merge emptyDoc defaults). */
  normalize?: (doc: Doc) => Doc
  /**
   * Called after a successful mutation (e.g. `router.invalidate()`).  For
   * `save` it runs AFTER the write; for `reloadLatest`/`discardDraft` it runs
   * BEFORE the refetch (matching the current editor's ordering).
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
  /** Replace or functionally update the entire doc. Does NOT reset status. */
  setDoc: (next: Doc | ((d: Doc) => Doc)) => void
  /** Update the clean JSON snapshot (default: current state.doc). */
  markClean: (doc?: Doc) => void
  /** Sync the latest pendingVersion from the loader (call from useEffect). */
  setPendingVersion: (v: number | undefined) => void
  /** Update baseRevision (rarely needed directly). */
  setBaseRevision: (v: number | undefined) => void
  /** Clear the current error. */
  clearError: () => void
  /** Save the current doc.  `overwrite` drops both OCC checks after a conflict. */
  save: (opts?: { publish?: boolean; overwrite?: boolean }) => Promise<void>
  /** Invalidate the router then refetch the doc; replaces the editor state with fresh data. */
  reloadLatest: () => Promise<void>
  /** Discard the pending draft, invalidate, then reload. */
  discardDraft: () => Promise<void>
}

// ─── Implementation ────────────────────────────────────────────────────────────

export function createDocEditorStore(
  options: CreateDocEditorOptions,
): DocEditorStore {
  const { transport, normalize, onSettled } = options

  const initialCleanJson = JSON.stringify(options.initialDoc)

  const store = new Store<DocEditorState>({
    doc: options.initialDoc,
    status: 'idle',
    busy: false,
    error: null,
    baseRevision: options.baseRevision,
    pendingVersion: options.pendingVersion,
    cleanJson: initialCleanJson,
  })

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function patch(update: Partial<DocEditorState>) {
    store.setState((s) => ({ ...s, ...update }))
  }

  function markCleanSnapshot(doc?: Doc) {
    const target = doc ?? store.state.doc
    patch({ cleanJson: JSON.stringify(target) })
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
    opts: { publish?: boolean; overwrite?: boolean } = {},
  ): Promise<void> {
    const { publish, overwrite } = opts
    patch({ busy: true, error: null })

    try {
      const s = store.state
      const result = await transport.save({
        doc: s.doc,
        expectedRevision: overwrite ? undefined : s.baseRevision,
        expectedPendingVersion: overwrite ? undefined : s.pendingVersion,
        publish,
      })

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

      // markClean uses the doc that was submitted (current state.doc, unchanged)
      markCleanSnapshot(store.state.doc)
      await onSettled?.()
    } catch (e) {
      patch({ error: { cause: e, publish } })
    } finally {
      patch({ busy: false })
    }
  }

  async function reloadLatest(): Promise<void> {
    patch({ busy: true, error: null })
    try {
      await onSettled?.()
      const fresh = await transport.reload()
      const next = normalize ? normalize(fresh) : fresh
      store.setState((s) => ({
        ...s,
        doc: next,
        cleanJson: JSON.stringify(next),
        baseRevision:
          typeof fresh._revision === 'number' ? fresh._revision : undefined,
        status: 'idle',
      }))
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
      const fresh = await transport.reload()
      const next = normalize ? normalize(fresh) : fresh
      store.setState((s) => ({
        ...s,
        doc: next,
        cleanJson: JSON.stringify(next),
        baseRevision:
          typeof fresh._revision === 'number' ? fresh._revision : undefined,
        status: 'idle',
      }))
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
    setDoc,
    markClean,
    setPendingVersion,
    setBaseRevision,
    clearError,
    save,
    reloadLatest,
    discardDraft,
  }
}
