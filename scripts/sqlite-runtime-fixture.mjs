import assert from 'node:assert/strict'
import { defineCms } from '../packages/core/dist/index.js'
import { sqliteStorage } from '../packages/core/dist/storage.js'
import {
  closeStore,
  commitDocument,
  getAs,
  publicContext,
  searchAs,
} from '../packages/core/dist/server.js'

const read = async (id) =>
  (await getAs(publicContext(), { collection: 'post', id, populate: false }))
    ?.doc

const [mode, path] = process.argv.slice(2)
if (!path || !['write', 'verify'].includes(mode))
  throw new Error(
    'Usage: node scripts/sqlite-runtime-fixture.mjs write|verify <database-path>',
  )

defineCms({
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  ],
  blockTypes: [],
  storage: sqliteStorage({ path }),
})

try {
  if (mode === 'write') {
    await commitDocument('post', 'runtime', {
      title: 'Modern runtime',
      published: true,
    })
  } else {
    assert.equal((await read('runtime'))?.title, 'Modern runtime')
    await commitDocument('post', 'runtime', {
      title: 'Minimum runtime',
      published: true,
    })
    assert.equal(
      (
        await searchAs(publicContext(), {
          collection: 'post',
          query: 'Minimum',
        })
      ).total,
      1,
    )
    assert.equal((await read('runtime'))?._revision, 2)
  }
  console.log(
    `SQLite runtime compatibility fixture: ${mode} passed on ${process.version}`,
  )
} finally {
  await closeStore()
}
