import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { quickjsInterfaceRuntime } from '../src/interfaces-quickjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  defineCms,
  defineInterfaceCollection,
  normalizeSession,
  interfaceScheduleHandlers,
  interfaceScheduleSchema,
  getCmsConfig,
} from '../src/index'
import type { CmsOpContext, InterfaceDefinition } from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  getStorage,
  getInterfaceScheduleStatus,
  handleInterfaceScheduleEvent,
  readInterface,
  refreshInterfaceComponents,
  refreshInterfaceSnapshot,
  reject,
  runEventDispatch,
  runInterfaceSchedules,
  setInterfaceSchedulePaused,
  submitInterface,
  accessContext,
  systemContext,
  getAs,
} from '../src/server'

let dir: string
let enabled = true
const ctx = (): CmsOpContext => {
  const session = normalizeSession({ id: 'owner', role: 'admin' })
  return {
    actor: 'owner',
    session,
    access: accessContext({ session, mode: 'edit' }),
  }
}
const definition = (): InterfaceDefinition => ({
  version: 1,
  initialState: {},
  rootIds: ['count'],
  nodes: [
    {
      id: 'count',
      type: 'metric',
      props: { label: 'Recipes' },
      children: [],
      dataSource:
        'const data = await cms_query({collection:"recipes"}); if(data.items.some(i => i.title === "Bad")) throw new Error("Cannot compute report"); return {value:data.total};',
    },
  ],
})
const time = (value: string) => {
  vi.setSystemTime(new Date(value))
  return value
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  time('2026-10-11T09:00:00Z')
  enabled = true
  dir = mkdtempSync(join(tmpdir(), 'cms-interface-schedules-'))
  defineCms({
    dataDir: dir,
    blockTypes: [],
    collections: [
      defineInterfaceCollection(),
      {
        name: 'recipes',
        label: 'Recipes',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
      {
        name: 'other',
        label: 'Other',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
    ],
    interfaces: {
      collection: 'interfaces',
      runtime: quickjsInterfaceRuntime(),
      scheduleSession: () => (enabled ? ctx().session : null),
    },
    events: { dispatch: 'manual' },
    eventHandlers: interfaceScheduleHandlers(
      'interfaces',
      handleInterfaceScheduleEvent,
    ),
  })
  await commitDocument('recipes', 'cake', { title: 'Cake', published: true })
})
afterEach(async () => {
  await closeStore()
  rmSync(dir, { recursive: true, force: true })
  vi.useRealTimers()
})
async function publish(
  schedule = '* * * * *',
  mode: 'snapshot' | 'live' = 'snapshot',
  next = definition(),
) {
  const proposal = await submitInterface(
    {
      id: 'recipe-count',
      title: 'Recipe count',
      kind: 'report',
      mode,
      definition: next,
      expectedRevision: 0,
      expectedPendingVersion: 0,
      schedule: mode === 'snapshot' ? { cron: schedule } : null,
    },
    ctx(),
  )
  await approve(proposal.pendingId, { session: ctx().session })
  await runEventDispatch()
}
const value = async () =>
  (await readInterface('recipe-count', 'report', {}, ctx())).result.nodes[0]
    ?.props.value
describe('scheduled persistent snapshots and component subscriptions', () => {
  it('validates bounded cron values and rejects scheduling live views or without an owner resolver', async () => {
    for (const cron of [
      '99 * * * *',
      '0-9999999 * * * *',
      '* 24 * * *',
      '* * 0 * *',
      '* * * * 8',
      '*//2 * * * *',
      '1e1 * * * *',
    ])
      expect(interfaceScheduleSchema.safeParse({ cron }).success).toBe(false)
    expect(
      interfaceScheduleSchema.safeParse({ cron: '0 9 * * MON' }).success,
    ).toBe(true)
    getCmsConfig().interfaces!.scheduleSession = undefined
    await expect(publish()).rejects.toThrow('scheduleSession')
  })
  it('publishes new audited revisions at due times, skips duplicate deliveries, and coalesces missed runs after reopen', async () => {
    await publish()
    expect(
      (await getInterfaceScheduleStatus('recipe-count', ctx())).status
        ?.nextRunAt,
    ).toBe('2026-10-11T09:01:00.000Z')
    await commitDocument('recipes', 'soup', { title: 'Soup' })
    const before = (await getInterfaceScheduleStatus('recipe-count', ctx()))
      .status
    await runEventDispatch({ now: time('2026-10-11T09:01:00Z') })
    expect(await value()).toBe(2)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(2)
    // Simulate a crash after the atomic revision/run receipt, before status advanced.
    await (
      await getStorage()
    ).setMeta(
      'cms:interface:schedule:interfaces:recipe-count',
      JSON.stringify(before),
    )
    await runInterfaceSchedules({ now: '2026-10-11T09:01:00Z' })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(2)
    await closeStore()
    await runEventDispatch({ now: time('2026-10-11T12:00:00Z') })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(3)
    expect(
      (await getInterfaceScheduleStatus('recipe-count', ctx())).status
        ?.nextRunAt,
    ).toBe('2026-10-11T12:01:00.000Z')
  })
  it('pauses immediately, survives reopening, resumes, and refuses non-admin/stale controls', async () => {
    await publish()
    await setInterfaceSchedulePaused(
      { id: 'recipe-count', paused: true, expectedRevision: 1 },
      ctx(),
    )
    await closeStore()
    await runEventDispatch({ now: time('2026-10-11T09:01:00Z') })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(1)
    expect(
      (await getInterfaceScheduleStatus('recipe-count', ctx())).status?.paused,
    ).toBe(true)
    await expect(
      setInterfaceSchedulePaused(
        { id: 'recipe-count', paused: false, expectedRevision: 2 },
        ctx(),
      ),
    ).rejects.toThrow('changed')
    await expect(
      getInterfaceScheduleStatus('recipe-count', {
        actor: 'viewer',
        session: normalizeSession({ id: 'viewer', role: 'viewer' }),
      }),
    ).rejects.toThrow('administrator')
    await setInterfaceSchedulePaused(
      { id: 'recipe-count', paused: false, expectedRevision: 1 },
      ctx(),
    )
    await runInterfaceSchedules()
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(2)
  })
  it('rechecks the owner and waits for pending edits without publishing them or overwriting the live report', async () => {
    await publish()
    enabled = false
    await runEventDispatch({ now: time('2026-10-11T09:01:00Z') })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(1)
    expect(
      (await getInterfaceScheduleStatus('recipe-count', ctx())).status
        ?.lastError,
    ).toContain('owner')
    enabled = true
    const pending = await submitInterface(
      {
        id: 'recipe-count',
        title: 'Unapproved title',
        kind: 'report',
        mode: 'snapshot',
        definition: definition(),
        schedule: { cron: '* * * * *' },
        expectedRevision: 1,
        expectedPendingVersion: 0,
      },
      ctx(),
    )
    await runEventDispatch({ now: time('2026-10-11T09:02:00Z') })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Recipe count')
    expect(
      (await getInterfaceScheduleStatus('recipe-count', ctx())).status
        ?.lastError,
    ).toContain('review')
    await expect(
      refreshInterfaceSnapshot('recipe-count', ctx()),
    ).rejects.toThrow('review')
    await reject(pending.pendingId)
    await runEventDispatch({ now: time('2026-10-11T09:03:00Z') })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(2)
  })
  it('retains the last good snapshot, backs off failures, and pauses a repeatedly failing report', async () => {
    await publish()
    await commitDocument('recipes', 'bad', { title: 'Bad' })
    time('2026-10-11T09:01:00Z')
    for (let attempt = 1; attempt <= 5; attempt++) {
      await runInterfaceSchedules()
      const state = (await getInterfaceScheduleStatus('recipe-count', ctx()))
        .status
      expect(state?.failures).toBe(attempt)
      expect(state?.lastError).toContain('Cannot compute')
      expect(await value()).toBe(1)
      if (state?.retryAt) time(state.retryAt)
    }
    expect(
      (await getInterfaceScheduleStatus('recipe-count', ctx())).status
        ?.pausedBy,
    ).toBe('failure')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'interfaces',
            id: 'recipe-count',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(1)
  })
  it('refreshes only affected components and detects published definition changes', async () => {
    const next = definition()
    next.nodes.push({
      id: 'other',
      type: 'metric',
      props: {},
      children: [],
      dataSource:
        'const data = await cms_query({collection:"other"}); return {value:data.total};',
    })
    next.rootIds.push('other')
    await publish('', 'live', next)
    const view = await readInterface('recipe-count', 'report', {}, ctx())
    expect(view.result.subscriptions).toEqual({
      count: ['recipes'],
      other: ['other'],
    })
    const partial = await refreshInterfaceComponents(
      {
        id: 'recipe-count',
        kind: 'report',
        state: {},
        expectedRevision: 1,
        componentIds: ['count'],
      },
      ctx(),
    )
    expect(partial.partial).toBe(true)
    expect(partial.result.nodes.map((n) => n.id)).toEqual(['count'])
    const full = await refreshInterfaceComponents(
      {
        id: 'recipe-count',
        kind: 'report',
        state: {},
        expectedRevision: 99,
        componentIds: ['count'],
      },
      ctx(),
    )
    expect(full.partial).toBe(false)
    expect(full.result.nodes).toHaveLength(2)
  })
})
