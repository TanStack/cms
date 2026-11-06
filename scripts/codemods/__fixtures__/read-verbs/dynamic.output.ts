export async function importPeople(ids: Array<string>) {
  const { stageWrite, systemContext, getAs } =
    await import('@tanstack/cms-core/server')
  const existing = systemContext('import: create or update')
  for (const id of ids) {
    const person = (await getAs(existing, { collection: 'person', id, staged: false, populate: false }))?.doc ?? null
    await stageWrite({
      collection: 'person',
      docId: id,
      type: person ? 'update' : 'create',
      doc: { name: id },
    })
  }
}
