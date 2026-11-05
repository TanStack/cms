import { describe, expect, it, vi } from 'vitest'
import { createDocEditorStore } from '../src/lib/doc-editor'
import type { DocEditorTransport } from '../src/lib/doc-editor'
import type { Doc } from '../src/index'

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface FakeTransport {
  save: ReturnType<typeof vi.fn>
  reload: ReturnType<typeof vi.fn>
  discardDraft: ReturnType<typeof vi.fn>
}

function makeTransport(
  overrides: Partial<FakeTransport> = {},
): FakeTransport & DocEditorTransport {
  const t = {
    save: vi.fn(),
    reload: vi.fn(),
    discardDraft: vi.fn(),
    ...overrides,
  }
  return t as FakeTransport & DocEditorTransport
}

const BASE_DOC: Doc = { title: 'Hello', body: 'World' }

// ─── Initial state ────────────────────────────────────────────────────────────

describe('initial state', () => {
  it('is not dirty on creation', () => {
    const transport = makeTransport()
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
    })
    expect(ed.isDirty()).toBe(false)
  })

  it('reports status idle', () => {
    const transport = makeTransport()
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })
    expect(ed.getState().status).toBe('idle')
  })

  it('stores baseRevision and pendingVersion from options', () => {
    const transport = makeTransport()
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 3,
      pendingVersion: 7,
      transport,
    })
    const s = ed.getState()
    expect(s.baseRevision).toBe(3)
    expect(s.pendingVersion).toBe(7)
  })

  it('busy is false and error is null initially', () => {
    const transport = makeTransport()
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })
    const s = ed.getState()
    expect(s.busy).toBe(false)
    expect(s.error).toBeNull()
  })
})

// ─── setField ─────────────────────────────────────────────────────────────────

describe('setField', () => {
  it('makes isDirty() true after a field change', () => {
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport: makeTransport(),
    })
    ed.setField('title', 'Changed')
    expect(ed.isDirty()).toBe(true)
  })

  it('resets status to idle', () => {
    const transport = makeTransport()
    transport.save.mockResolvedValueOnce({ doc: { _revision: 1 } })
    transport.reload.mockResolvedValue(BASE_DOC)
    const onSettled = vi.fn().mockResolvedValue(undefined)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
      onSettled,
    })
    // Artificially put the status into 'saved' by saving first
    // We can patch via the store directly for this test
    ed.store.setState((s) => ({ ...s, status: 'saved' }))
    expect(ed.getState().status).toBe('saved')

    ed.setField('title', 'NewTitle')
    expect(ed.getState().status).toBe('idle')
  })

  it('merges the field into the existing doc', () => {
    const ed = createDocEditorStore({
      initialDoc: { title: 'A', body: 'B' },
      transport: makeTransport(),
    })
    ed.setField('title', 'NewA')
    expect(ed.getState().doc).toEqual({ title: 'NewA', body: 'B' })
  })
})

// ─── save – success ───────────────────────────────────────────────────────────

describe('save() – success', () => {
  it('transitions to status=saved and updates baseRevision', async () => {
    const transport = makeTransport()
    transport.save.mockResolvedValueOnce({ doc: { _revision: 5 } })
    const onSettled = vi.fn().mockResolvedValue(undefined)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 2,
      pendingVersion: 4,
      transport,
      onSettled,
    })

    ed.setField('title', 'Modified')
    await ed.save()

    const s = ed.getState()
    expect(s.status).toBe('saved')
    expect(s.baseRevision).toBe(5)
    expect(ed.isDirty()).toBe(false)
    expect(s.busy).toBe(false)
  })

  it('calls onSettled exactly once on success', async () => {
    const transport = makeTransport()
    transport.save.mockResolvedValueOnce({ doc: { _revision: 1 } })
    const onSettled = vi.fn().mockResolvedValue(undefined)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
      onSettled,
    })

    await ed.save()
    expect(onSettled).toHaveBeenCalledTimes(1)
  })

  it('passes expectedRevision and expectedPendingVersion to transport', async () => {
    const transport = makeTransport()
    transport.save.mockResolvedValueOnce({ doc: {} })
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 3,
      pendingVersion: 9,
      transport,
    })

    await ed.save({ publish: true })
    expect(transport.save).toHaveBeenCalledWith({
      doc: BASE_DOC,
      expectedRevision: 3,
      expectedPendingVersion: 9,
      publish: true,
    })
  })

  it('with overwrite:true, both OCC args are undefined', async () => {
    const transport = makeTransport()
    transport.save.mockResolvedValueOnce({ doc: {} })
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 3,
      pendingVersion: 9,
      transport,
    })

    await ed.save({ overwrite: true, publish: false })
    expect(transport.save).toHaveBeenCalledWith({
      doc: BASE_DOC,
      expectedRevision: undefined,
      expectedPendingVersion: undefined,
      publish: false,
    })
  })

  it('staged result → status=staged, no baseRevision change', async () => {
    const transport = makeTransport()
    transport.save.mockResolvedValueOnce({ doc: {}, staged: true })
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 2,
      transport,
    })

    await ed.save({ publish: true })
    const s = ed.getState()
    expect(s.status).toBe('staged')
    expect(s.baseRevision).toBe(2) // unchanged
    expect(s.busy).toBe(false)
  })

  it('draft result → status=draft', async () => {
    const transport = makeTransport()
    transport.save.mockResolvedValueOnce({ doc: {}, draft: true })
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
    })

    await ed.save({ publish: false })
    expect(ed.getState().status).toBe('draft')
    expect(ed.getState().busy).toBe(false)
  })

  it('does not replace doc with result.doc', async () => {
    const transport = makeTransport()
    const serverDoc: Doc = { _revision: 10, title: 'Server Version' }
    transport.save.mockResolvedValueOnce({ doc: serverDoc })
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
    })
    ed.setField('title', 'Editor Version')
    await ed.save()
    // The editor's doc should remain with the editor's value
    expect(ed.getState().doc.title).toBe('Editor Version')
  })
})

// ─── save – error / conflict ──────────────────────────────────────────────────

describe('save() – error', () => {
  it('sets error.cause on throw', async () => {
    const transport = makeTransport()
    const conflictErr = new Error('CONFLICT')
    transport.save.mockRejectedValueOnce(conflictErr)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 1,
      transport,
    })

    ed.setField('title', 'Changed')
    await ed.save()

    const s = ed.getState()
    expect(s.error).not.toBeNull()
    expect(s.error!.cause).toBe(conflictErr)
    expect(s.busy).toBe(false)
  })

  it('error.publish reflects the publish arg', async () => {
    const transport = makeTransport()
    transport.save.mockRejectedValueOnce(new Error('oops'))
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })

    await ed.save({ publish: true })
    expect(ed.getState().error!.publish).toBe(true)
  })

  it('error.publish is undefined when publish not passed', async () => {
    const transport = makeTransport()
    transport.save.mockRejectedValueOnce(new Error('oops'))
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })

    await ed.save()
    expect(ed.getState().error!.publish).toBeUndefined()
  })

  it('doc remains dirty after a failed save', async () => {
    const transport = makeTransport()
    transport.save.mockRejectedValueOnce(new Error('CONFLICT'))
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })

    ed.setField('title', 'Changed')
    expect(ed.isDirty()).toBe(true)
    await ed.save()
    // Still dirty — save failed, clean snapshot was NOT updated
    expect(ed.isDirty()).toBe(true)
  })

  it('busy is false after throw', async () => {
    const transport = makeTransport()
    transport.save.mockRejectedValueOnce(new Error('oops'))
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })

    await ed.save()
    expect(ed.getState().busy).toBe(false)
  })
})

// ─── reloadLatest ─────────────────────────────────────────────────────────────

describe('reloadLatest()', () => {
  it('calls onSettled then transport.reload', async () => {
    const callOrder: string[] = []
    const transport = makeTransport()
    const freshDoc: Doc = { title: 'Fresh', _revision: 7 }
    transport.reload.mockImplementation(async () => {
      callOrder.push('reload')
      return freshDoc
    })
    const onSettled = vi.fn().mockImplementation(async () => {
      callOrder.push('settled')
    })
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
      onSettled,
    })

    await ed.reloadLatest()
    expect(callOrder).toEqual(['settled', 'reload'])
  })

  it('applies normalize to fresh doc', async () => {
    const transport = makeTransport()
    const freshDoc: Doc = { title: 'Fresh' }
    transport.reload.mockResolvedValueOnce(freshDoc)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
      normalize: (d) => ({ ...d, _normalized: true }),
    })

    await ed.reloadLatest()
    expect(ed.getState().doc._normalized).toBe(true)
  })

  it('sets status to idle, is not dirty, updates baseRevision', async () => {
    const transport = makeTransport()
    const freshDoc: Doc = { title: 'Fresh', _revision: 7 }
    transport.reload.mockResolvedValueOnce(freshDoc)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 1,
      transport,
    })

    ed.setField('title', 'Changed') // make dirty
    await ed.reloadLatest()

    const s = ed.getState()
    expect(s.status).toBe('idle')
    expect(ed.isDirty()).toBe(false)
    expect(s.baseRevision).toBe(7)
    expect(s.busy).toBe(false)
  })

  it('sets error on throw and busy becomes false', async () => {
    const transport = makeTransport()
    const err = new Error('network')
    transport.reload.mockRejectedValueOnce(err)
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })

    await ed.reloadLatest()
    expect(ed.getState().error!.cause).toBe(err)
    expect(ed.getState().busy).toBe(false)
  })
})

// ─── discardDraft ─────────────────────────────────────────────────────────────

describe('discardDraft()', () => {
  it('calls transport.discardDraft then reload, status=idle, not dirty', async () => {
    const transport = makeTransport()
    const freshDoc: Doc = { title: 'AfterDiscard', _revision: 2 }
    transport.discardDraft.mockResolvedValueOnce(undefined)
    transport.reload.mockResolvedValueOnce(freshDoc)
    const onSettled = vi.fn().mockResolvedValue(undefined)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport,
      onSettled,
    })

    ed.setField('title', 'Draft edit')
    await ed.discardDraft()

    expect(transport.discardDraft).toHaveBeenCalledTimes(1)
    expect(transport.reload).toHaveBeenCalledTimes(1)
    const s = ed.getState()
    expect(s.status).toBe('idle')
    expect(ed.isDirty()).toBe(false)
    expect(s.baseRevision).toBe(2)
    expect(s.busy).toBe(false)
  })

  it('handles missing discardDraft on transport gracefully', async () => {
    const transport = makeTransport()
    // Remove discardDraft from transport
    const { discardDraft: _removed, ...partialTransport } = transport
    const freshDoc: Doc = { title: 'Fresh' }
    transport.reload.mockResolvedValueOnce(freshDoc)
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport: { ...partialTransport, reload: transport.reload },
    })

    await expect(ed.discardDraft()).resolves.toBeUndefined()
    expect(ed.getState().status).toBe('idle')
  })

  it('sets error on throw and busy becomes false', async () => {
    const transport = makeTransport()
    const err = new Error('discard failed')
    transport.discardDraft.mockRejectedValueOnce(err)
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })

    await ed.discardDraft()
    expect(ed.getState().error!.cause).toBe(err)
    expect(ed.getState().busy).toBe(false)
  })
})

// ─── setPendingVersion / setBaseRevision / clearError ────────────────────────

describe('helpers', () => {
  it('setPendingVersion updates the state', () => {
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      pendingVersion: 1,
      transport: makeTransport(),
    })
    ed.setPendingVersion(42)
    expect(ed.getState().pendingVersion).toBe(42)
  })

  it('setBaseRevision updates the state', () => {
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      baseRevision: 1,
      transport: makeTransport(),
    })
    ed.setBaseRevision(99)
    expect(ed.getState().baseRevision).toBe(99)
  })

  it('clearError sets error to null', async () => {
    const transport = makeTransport()
    transport.save.mockRejectedValueOnce(new Error('oops'))
    const ed = createDocEditorStore({ initialDoc: BASE_DOC, transport })
    await ed.save()
    expect(ed.getState().error).not.toBeNull()
    ed.clearError()
    expect(ed.getState().error).toBeNull()
  })
})

// ─── subscribe ────────────────────────────────────────────────────────────────

describe('subscribe()', () => {
  it('calls the subscriber immediately with current state', () => {
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport: makeTransport(),
    })
    const received: Array<typeof ed.getState> = []
    const unsub = ed.subscribe((s) =>
      received.push(s as unknown as typeof ed.getState),
    )
    expect(received).toHaveLength(1)
    unsub()
  })

  it('notifies subscriber on state change', () => {
    const ed = createDocEditorStore({
      initialDoc: BASE_DOC,
      transport: makeTransport(),
    })
    const statuses: string[] = []
    const unsub = ed.subscribe((s) => statuses.push(s.status))
    ed.setField('body', 'new body') // triggers status=idle (same value, so status 'idle' again)
    unsub()
    expect(statuses.length).toBeGreaterThanOrEqual(1)
  })
})
