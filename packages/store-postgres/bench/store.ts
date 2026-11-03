import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { createPostgresStorage } from '../src'

const connectionString = process.env.POSTGRES_TEST_URL
if (!connectionString)
  throw new Error(
    'Set POSTGRES_TEST_URL to a scratch Postgres database before running this benchmark.',
  )
const storage = createPostgresStorage({
  connectionString,
  prefix: `bench_${randomUUID().replaceAll('-', '').slice(0, 12)}_`,
})
const now = new Date().toISOString()
const size = 10_000
try {
  await storage.init()
  const start = performance.now()
  await Promise.all(
    Array.from({ length: 10 }, (_, batch) =>
      storage.transact(async (tx) => {
        for (let i = batch * 1000; i < (batch + 1) * 1000; i++) {
          const id = `post-${String(i).padStart(5, '0')}`
          const title = `Benchmark article ${i}`
          const locale = i % 3 === 0 ? 'fr' : 'en'
          const published = i % 2 === 0
          await tx.putDocument(
            {
              collection: 'post',
              id,
              doc: {
                title,
                locale,
                published,
                body: `Content for document ${i}`,
                rank: i % 100,
              } as never,
              updatedAt: now,
            },
            {
              title,
              locale,
              published,
              slug: id,
              publishAt: null,
              unpublishAt: null,
              deletedAt: null,
            },
          )
        }
      }),
    ),
  )
  const insertMs = performance.now() - start
  const query = {
    collections: ['post'],
    publishedOnly: true,
    locale: 'en',
    sort: { field: 'id' },
    limit: 20,
  }
  for (let i = 0; i < 10; i++) await storage.queryDocuments(query)
  const samples: Array<number> = []
  for (let i = 0; i < 100; i++) {
    const before = performance.now()
    const result = await storage.queryDocuments(query)
    if (result.items.length !== 20 || result.total !== 3333)
      throw new Error('Benchmark query returned incorrect results.')
    samples.push(performance.now() - before)
  }
  samples.sort((a, b) => a - b)
  console.log(
    JSON.stringify(
      {
        documents: size,
        insertMs: Math.round(insertMs),
        filteredListP50Ms: Number(samples[49].toFixed(2)),
        filteredListP95Ms: Number(samples[94].toFixed(2)),
        samples: samples.length,
      },
      null,
      2,
    ),
  )
} finally {
  await storage.migrateTo(0)
  await storage.close()
}
