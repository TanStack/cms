import { afterEach, describe, expect, it } from 'vitest'
import {
  CmsError,
  defineCollection,
  defineCms,
  runWithCmsConfig,
} from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  getStorage,
} from '@tanstack/cms-core/server'
import { createStorage, newPrefix, url } from './helpers'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'reservationKey', label: 'Reservation key', type: 'text' },
  ],
  hooks: {
    beforeCommit: async ({ id, after, tx }) => {
      const reservationKey = after?.reservationKey
      if (typeof reservationKey !== 'string' || !reservationKey) return
      if (!tx.lockCollection) {
        throw new CmsError(
          'Reservation checks require a transaction lock.',
          'NOT_CONFIGURED',
        )
      }
      await tx.lockCollection('post')
      const { items } = await tx.queryDocuments({
        collections: ['post'],
        where: [
          { field: 'reservationKey', value: reservationKey, scalar: true },
        ],
        limit: 2,
      })
      if (items.some((item) => item.id !== id)) {
        throw new CmsError(
          'Reservation key is already in use.',
          'VALIDATION_FAILED',
        )
      }
    },
  },
})

function config(storage: ReturnType<typeof createStorage>) {
  return defineCms({
    collections: [post],
    blockTypes: [],
    storage,
    events: { dispatch: 'manual' },
  })
}

afterEach(closeStore)

describe.skipIf(!url)('PostgreSQL transactional beforeCommit hooks', () => {
  it('serializes independent connections and rejects the duplicate in the hook', async () => {
    const prefix = newPrefix()
    const first = createStorage(prefix)
    const second = createStorage(prefix)
    const firstConfig = config(first)
    const secondConfig = config(second)
    await runWithCmsConfig(firstConfig, getStorage)
    await runWithCmsConfig(secondConfig, getStorage)

    await runWithCmsConfig(firstConfig, () =>
      commitDocument('post', 'first', {
        title: 'First',
        reservationKey: 'initial-first',
      }),
    )
    await runWithCmsConfig(firstConfig, () =>
      commitDocument('post', 'second', {
        title: 'Second',
        reservationKey: 'initial-second',
      }),
    )

    let transactionCount = 0
    let release!: () => void
    const bothTransactionsStarted = new Promise<void>((resolve) => {
      release = resolve
    })
    const lockOrder = new Map<number, Array<string>>()
    for (const storage of [first, second]) {
      const transaction = storage.transaction.bind(storage)
      storage.transaction = (fn) =>
        transaction(async (tx) => {
          const transactionId = transactionCount++
          const events: Array<string> = []
          lockOrder.set(transactionId, events)
          if (transactionCount === 2) release()
          await bothTransactionsStarted
          return fn({
            ...tx,
            lockCollection: async (collection) => {
              events.push(`lock:${collection}`)
              await tx.lockCollection?.(collection)
            },
            getDocument: (collection, id) => {
              events.push(`get:${collection}/${id}`)
              return tx.getDocument(collection, id)
            },
          })
        })
    }

    const results = await Promise.allSettled([
      runWithCmsConfig(firstConfig, () =>
        commitDocument('post', 'first', {
          title: 'First',
          reservationKey: 'shared',
        }),
      ),
      runWithCmsConfig(secondConfig, () =>
        commitDocument('post', 'second', {
          title: 'Second',
          reservationKey: 'shared',
        }),
      ),
    ])

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected')
    expect(rejected).toBeDefined()
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Reservation key is already in use.',
    })
    for (const events of lockOrder.values()) {
      const firstDocumentRead = events.findIndex((event) =>
        event.startsWith('get:'),
      )
      const collectionLocks = events.filter((event) => event === 'lock:post')
      expect(events[0]).toBe('lock:post')
      expect(firstDocumentRead).toBeGreaterThan(0)
      expect(collectionLocks).toHaveLength(2)
    }
  })

  it('prelocks hook collections in one order before cross-collection reads', async () => {
    const alpha = defineCollection({
      name: 'alpha',
      label: 'Alpha',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
      hooks: {
        beforeCommit: async ({ tx }) => {
          await tx.lockCollection?.('beta')
          await tx.getDocument('beta', 'b')
        },
      },
    })
    const beta = defineCollection({
      name: 'beta',
      label: 'Beta',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
      hooks: {
        beforeCommit: async ({ tx }) => {
          await tx.lockCollection?.('alpha')
          await tx.getDocument('alpha', 'a')
        },
      },
    })
    const prefix = newPrefix()
    const first = createStorage(prefix)
    const second = createStorage(prefix)
    const pairConfig = (storage: ReturnType<typeof createStorage>) =>
      defineCms({
        collections: [alpha, beta],
        blockTypes: [],
        storage,
        events: { dispatch: 'manual' },
      })
    const firstConfig = pairConfig(first)
    const secondConfig = pairConfig(second)
    await runWithCmsConfig(firstConfig, getStorage)
    await runWithCmsConfig(secondConfig, getStorage)
    await runWithCmsConfig(firstConfig, () =>
      commitDocument('alpha', 'a', { title: 'Before alpha' }),
    )
    await runWithCmsConfig(firstConfig, () =>
      commitDocument('beta', 'b', { title: 'Before beta' }),
    )

    let transactions = 0
    let release!: () => void
    const bothTransactionsStarted = new Promise<void>((resolve) => {
      release = resolve
    })
    for (const storage of [first, second]) {
      const transaction = storage.transaction.bind(storage)
      storage.transaction = (fn) =>
        transaction(async (tx) => {
          transactions += 1
          if (transactions === 2) release()
          await bothTransactionsStarted
          return fn(tx)
        })
    }

    const results = await Promise.allSettled([
      runWithCmsConfig(firstConfig, () =>
        commitDocument('alpha', 'a', { title: 'After alpha' }),
      ),
      runWithCmsConfig(secondConfig, () =>
        commitDocument('beta', 'b', { title: 'After beta' }),
      ),
    ])

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(2)
  })
})
