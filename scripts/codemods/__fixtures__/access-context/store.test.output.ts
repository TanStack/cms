import { expect, it } from 'vitest'
import { commitDocument, readDocument, systemContext, readDocumentAs, listRevisionsAs, queryDocumentsAs } from '../src/server'

it('commits', async () => {
  await commitDocument('post', 'one', { title: 'One' })
  expect(await readDocumentAs(systemContext('test'), 'post', 'one')).toMatchObject({ title: 'One' })
  expect(await listRevisionsAs(systemContext('test'), 'post', 'one')).toHaveLength(1)
  const { items } = await queryDocumentsAs(systemContext('test'), { collection: 'post' })
  expect(items).toHaveLength(1)
  const storage = { listRevisions: async () => [] }
  expect(await storage.listRevisions()).toEqual([])
  expect(typeof readDocument).toBe('function')
})
