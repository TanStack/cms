import assert from 'node:assert/strict'
import { defineCms } from '../packages/core/dist/index.js'
import { sqliteStorage } from '../packages/core/dist/storage.js'
import {
  closeStore,
  commitDocument,
  queryDocuments,
  readDocument,
} from '../packages/core/dist/server.js'

const [mode, path] = process.argv.slice(2)
if (!path || !['write', 'verify'].includes(mode))
  throw new Error(
    'Usage: node scripts/sqlite-runtime-fixture.mjs write|verify <database-path>',
  )

defineCms({
  collections: {
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  },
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
    assert.equal(
      (await readDocument('post', 'runtime'))?.title,
      'Modern runtime',
    )
    await commitDocument('post', 'runtime', {
      title: 'Minimum runtime',
      published: true,
    })
    assert.equal(
      (await queryDocuments({ collection: 'post', query: 'Minimum' })).total,
      1,
    )
    assert.equal((await readDocument('post', 'runtime'))?._revision, 2)
  }
  console.log(
    `SQLite runtime compatibility fixture: ${mode} passed on ${process.version}`,
  )
} finally {
  await closeStore()
}
