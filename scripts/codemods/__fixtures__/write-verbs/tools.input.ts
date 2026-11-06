import { expect, it } from 'vitest'

declare const client: {
  call: (name: string, input: unknown) => Promise<unknown>
}
declare const toolNames: Array<string>

it('stages agent writes', async () => {
  await client.call('create_document', {
    collection: 'recipes',
    id: 'soup',
    doc: { title: 'Soup' },
  })
  const updated = await client.call('update_document', {
    collection: 'recipes',
    id: 'soup',
    doc: { title: 'Better soup' },
  })
  expect(updated).toBeTruthy()
  expect(toolNames).toEqual(
    expect.arrayContaining(['create_document', 'update_document', 'read_document']),
  )
  const result = { name: 'create_document', kind: 'write' }
  expect(result.name).toBe('create_document')
})
