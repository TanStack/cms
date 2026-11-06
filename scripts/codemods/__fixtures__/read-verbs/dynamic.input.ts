export async function importPeople(ids: Array<string>) {
  const { stageWrite, systemContext, readDocumentAs } =
    await import('@tanstack/cms-core/server')
  const existing = systemContext('import: create or update')
  for (const id of ids) {
    const person = await readDocumentAs(existing, 'person', id)
    await stageWrite({
      collection: 'person',
      docId: id,
      type: person ? 'update' : 'create',
      doc: { name: id },
    })
  }
}
