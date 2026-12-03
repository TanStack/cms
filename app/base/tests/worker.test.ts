import { afterEach, describe, expect, it, vi } from 'vitest'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  defineCms,
  normalizeSession,
  interfaceScheduleHandlers,
} from '@tanstack/cms-core'
import {
  accessContext,
  closeStore,
  commitDocument,
  submitInterface,
  approve,
  createDbUser,
  runEventDispatch,
  getInterfaceScheduleStatus,
  handleInterfaceScheduleEvent,
  setDbUserDisabled,
  setUserRole,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { definition as cmsDefinition } from '../src/cms.definition'
import { collectionRuntimes } from '../src/collection-runtime'
import { seed } from '../src/seed'
import {
  saveSchemaDraft,
  publishSchemaDraft,
  withSchemaRegistry,
} from '../src/schema-registry.server'
import { startBaseWorker, stopBaseWorker } from '../src/worker.server'
import { scheduleSession } from '../src/auth.server'

let dir: string | undefined
afterEach(async () => {
  await stopBaseWorker()
  await closeStore()
  if (dir) rmSync(dir, { recursive: true, force: true })
  delete process.env.CMS_DATA_DIR
  vi.useRealTimers()
})
describe('Base background interface worker', () => {
  it('loads the current database schema and refreshes an idle scheduled report using current DB auth', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-11T09:00:00Z'))
    dir = mkdtempSync(join(tmpdir(), 'base-worker-'))
    process.env.CMS_DATA_DIR = dir
    defineCms(cmsDefinition, {
      collections: collectionRuntimes,
      seed,
      blockTypes: [],
      dataDir: dir,
      interfaces: {
        collection: 'interfaces',
        scheduleSession,
        runtime: quickjsInterfaceRuntime(),
      },
      events: { dispatch: 'manual' },
      eventHandlers: interfaceScheduleHandlers(
        'interfaces',
        handleInterfaceScheduleEvent,
      ),
    })
    const owner = (
      await createDbUser({
        email: 'worker-owner@example.com',
        role: 'admin',
        password: 'worker-owner-password',
      })
    ).user
    const session = normalizeSession(owner)
    const ctx = {
      actor: owner.id,
      session,
      access: accessContext({ session, mode: 'edit' }),
    }
    const draft = await saveSchemaDraft(
      {
        definition: {
          name: 'recipes',
          label: 'Recipes',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        },
        expectedVersion: 0,
        expectedDraftVersion: 0,
      },
      ctx,
    )
    await publishSchemaDraft(
      { name: 'recipes', draftVersion: draft.draft!.version },
      ctx,
    )
    await withSchemaRegistry(true, async () => {
      await commitDocument('recipes', 'cake', { title: 'Cake' })
      const pending = await submitInterface(
        {
          id: 'scheduled',
          title: 'Scheduled',
          kind: 'report',
          mode: 'snapshot',
          schedule: { cron: '* * * * *' },
          definition: {
            version: 1,
            initialState: {},
            rootIds: ['count'],
            nodes: [
              {
                id: 'count',
                type: 'metric',
                props: {},
                children: [],
                dataSource:
                  'const data = await cms_query({collection:"recipes"}); return {value:data.total};',
              },
            ],
          },
          expectedRevision: 0,
          expectedPendingVersion: 0,
        },
        ctx,
      )
      await approve(pending.pendingId, { session: ctx.session })
      await runEventDispatch()
    })
    startBaseWorker()
    vi.setSystemTime(new Date('2026-10-11T09:01:00Z'))
    await expect
      .poll(
        async () =>
          (
            (
              await getAs(systemContext('test'), {
                collection: 'interfaces',
                id: 'scheduled',
                staged: false,
                populate: false,
              })
            )?.doc ?? null
          )?._revision,
        { timeout: 5000, interval: 100 },
      )
      .toBe(2)
    await stopBaseWorker()
    expect(
      (await getInterfaceScheduleStatus('scheduled', ctx)).status?.lastRevision,
    ).toBe(2)
    await setUserRole({
      userId: owner.id,
      role: 'admin',
      collections: ['interfaces'],
    })
    expect((await scheduleSession(owner.id))?.scope?.collections).toEqual([
      'interfaces',
    ])
    await setDbUserDisabled(owner.id, true)
    expect(await scheduleSession(owner.id)).toBeNull()
  })
})
