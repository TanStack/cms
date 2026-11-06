export async function importPeople(ids: Array<string>) {
  const { stageWrite, systemContext, getAs } =
    await import('@tanstack/cms-core/server')
  const existing = systemContext('import: create or update')
  for (const id of ids) {
    // TODO(read-verbs): unless this context is live, get returns the working copy (staged changes overlaid), not the stored row
    const person = (await getAs(existing, { collection: 'person', id, populate: false }))?.doc ?? null
    await stageWrite({
      collection: 'person',
      docId: id,
      type: person ? 'update' : 'create',
      doc: { name: id },
    })
  }
}
