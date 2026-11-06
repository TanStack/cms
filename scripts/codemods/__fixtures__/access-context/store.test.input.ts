import { expect, it } from 'vitest'
import {
  commitDocument,
  listRevisions,
  queryDocuments,
  readDocument,
} from '../src/server'

it('commits', async () => {
  await commitDocument('post', 'one', { title: 'One' })
  expect(await readDocument('post', 'one')).toMatchObject({ title: 'One' })
  expect(await listRevisions('post', 'one')).toHaveLength(1)
  const { items } = await queryDocuments({ collection: 'post' })
  expect(items).toHaveLength(1)
  const storage = { listRevisions: async () => [] }
  expect(await storage.listRevisions()).toEqual([])
  expect(typeof readDocument).toBe('function')
})
