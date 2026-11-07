import { afterEach, expect, it, vi } from 'vitest'
import { defineCms, runWithCmsConfig } from '../src/config'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  closeStore,
  commitDocument,
  getStorage,
  kickDispatch,
  runEventDispatch,
  listDeadLetterEvents,
} from '../src/server'
import type { CmsConfig, EventHandlerDefinition } from '../src/index'

const post = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' as const }],
}
function setup(
  handlers: ReadonlyArray<EventHandlerDefinition>,
  events: CmsConfig['events'] = {},
) {
  return defineCms({
    collections: [post],
    blockTypes: [],
    storage: createPgliteStorage(),
    eventHandlers: handlers,
    events,
  })
}
function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
afterEach(async () => {
  await closeStore()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('becomes idle on an empty outbox and shuts down its periodic wakeup', async () => {
  const cfg = setup([{ on: 'document.created', run() {} }], {
    dispatch: 'auto',
  })
  const storage = cfg.storage!
  const original = storage.claimEvents!.bind(storage)
  let polls = 0
  const claim = vi
    .spyOn(storage, 'claimEvents')
    .mockImplementation(async (...args) => {
      // Bound a regression that would otherwise starve the test's timer.
      if (++polls > 10) cfg.events!.dispatch = 'manual'
      return original(...args)
    })
  await getStorage()
  await new Promise((done) => setTimeout(done, 20))
  expect(polls).toBe(1)
  await closeStore()
  await new Promise((done) => setTimeout(done, 20))
  expect(claim).toHaveBeenCalledTimes(1)
})

it('delivers commits made after the initial empty drain', async () => {
  const delivered = gate()
  setup([{ on: 'document.created', run: () => delivered.resolve() }])
  await getStorage()
  await new Promise((done) => setTimeout(done, 10))
  await commitDocument('post', 'one', { title: 'One' })
  await delivered.promise
})

it('runs separate CMS configurations while another handler is paused', async () => {
  const entered = gate(),
    release = gate(),
    delivered = gate()
  const first = setup(
    [
      {
        on: 'document.created',
        run: async () => {
          entered.resolve()
          await release.promise
        },
      },
    ],
    { dispatch: 'manual' },
  )
  await commitDocument('post', 'one', { title: 'First' })
  const second = setup(
    [{ on: 'document.created', run: () => delivered.resolve() }],
    { dispatch: 'manual' },
  )
  await commitDocument('post', 'two', { title: 'Second' })
  first.events!.dispatch = 'auto'
  runWithCmsConfig(first, kickDispatch)
  await entered.promise
  second.events!.dispatch = 'auto'
  try {
    runWithCmsConfig(second, kickDispatch)
    await delivered.promise
  } finally {
    release.resolve()
    await closeStore()
    await first.storage!.close()
  }
})

it('awaits an in-flight handler before closing its storage', async () => {
  const entered = gate(),
    release = gate()
  const cfg = setup([
    {
      on: 'document.created',
      run: async ({ cms }) => {
        entered.resolve()
        await release.promise
        expect(await cms.readDocument('post', 'one')).not.toBeNull()
      },
    },
  ])
  const close = vi.spyOn(cfg.storage!, 'close')
  await commitDocument('post', 'one', { title: 'One' })
  await entered.promise
  const closing = closeStore()
  expect(close).not.toHaveBeenCalled()
  release.resolve()
  await closing
  expect(close).toHaveBeenCalledTimes(1)
})

it('wakes automatically for retries and cron without application traffic', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:59.000Z'))
  let attempts = 0,
    cron = 0
  setup(
    [
      {
        id: 'retry',
        on: 'document.created',
        run() {
          if (++attempts === 1) throw new Error('temporary')
        },
      },
      {
        id: 'clock',
        on: 'cron',
        schedule: '* * * * *',
        run() {
          cron++
        },
      },
    ],
    { baseRetryMs: 10, maxRetryMs: 10 },
  )
  await commitDocument('post', 'one', { title: 'One' })
  // Flush initial dispatch; the timer is the only wakeup after this point.
  await vi.advanceTimersByTimeAsync(0)
  expect(attempts).toBe(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(attempts).toBe(2)
  expect(cron).toBe(1)
})

it('honors each handler retry limit and persists completed deliveries across restart', async () => {
  const calls = { done: 0, once: 0, three: 0, late: 0 }
  const handlers: Array<EventHandlerDefinition> = [
    {
      // Handler ids are arbitrary strings, including inherited object keys.
      id: 'constructor',
      on: 'document.created',
      run() {
        calls.done++
      },
    },
    {
      id: 'once',
      on: 'document.created',
      maxAttempts: 1,
      run() {
        calls.once++
        throw new Error('once')
      },
    },
    {
      id: 'three',
      on: 'document.created',
      maxAttempts: 3,
      run() {
        calls.three++
        throw new Error('three')
      },
    },
  ]
  const cfg = setup(handlers, {
    dispatch: 'manual',
    baseRetryMs: 1,
    maxRetryMs: 1,
  })
  await commitDocument('post', 'one', { title: 'One' })
  expect((await runEventDispatch()).retried).toBe(1)
  // Use the same persisted rows with a new CMS config/runner, not in-memory delivery state.
  defineCms({
    ...cfg,
    collections: Object.values(cfg.collections),
    eventHandlers: [
      ...handlers,
      {
        id: 'late',
        on: 'document.created',
        maxAttempts: 2,
        run() {
          calls.late++
          throw new Error('late')
        },
      },
    ],
  })
  for (let i = 0; i < 2; i++) {
    await runEventDispatch({ now: new Date(Date.now() + 60_000).toISOString() })
  }
  expect(calls).toEqual({ done: 1, once: 1, three: 3, late: 2 })
  expect(await listDeadLetterEvents()).toHaveLength(1)
})
