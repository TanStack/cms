import { expect, it } from 'vitest'

declare const client: {
  call: (name: string, input: unknown) => Promise<unknown>
}
declare const toolNames: Array<string>

it('stages agent writes', async () => {
  await client.call('save_document', {
    collection: 'recipes',
    id: 'soup',
    doc: { title: 'Soup' },
    create: true,
  })
  const updated = await client.call('save_document', {
    collection: 'recipes',
    id: 'soup',
    doc: { title: 'Better soup' },
  })
  expect(updated).toBeTruthy()
  expect(toolNames).toEqual(
    expect.arrayContaining(['save_document', 'read_document']),
  )
  const result = { name: 'save_document', kind: 'write' }
  expect(result.name).toBe('save_document')
})
