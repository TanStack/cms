import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'

// Starts a throwaway Postgres for the suite when POSTGRES_TEST_URL is unset.
// Workers inherit process.env, so helpers.ts sees the URL at module load.
export default async function setup(): Promise<(() => Promise<void>) | void> {
  if (process.env.POSTGRES_TEST_URL) return

  const databaseDir = await mkdtemp(join(tmpdir(), 'cms-store-postgres-'))
  const port = await freePort()
  const server = new EmbeddedPostgres({
    databaseDir,
    port,
    user: 'postgres',
    password: 'postgres',
    persistent: false,
    onLog: () => {},
  })

  try {
    await server.initialise()
    await server.start()
  } catch (error) {
    await server.stop().catch(() => {})
    await rm(databaseDir, { recursive: true, force: true })
    throw error
  }

  process.env.POSTGRES_TEST_URL = `postgres://postgres:postgres@127.0.0.1:${port}/postgres`

  return async () => {
    delete process.env.POSTGRES_TEST_URL
    try {
      await server.stop()
    } finally {
      await rm(databaseDir, { recursive: true, force: true })
    }
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.unref()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => {
        if (address && typeof address === 'object') resolve(address.port)
        else
          reject(new Error('Could not allocate a port for embedded Postgres.'))
      })
    })
  })
}
