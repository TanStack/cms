import { actOnChange, getDocument, save, list } from '@tanstack/cms-api/start'

export async function publishTitle(id: string, title: string) {
  await save({
    data: { collection: 'post', id, doc: { title }, publish: true },
  })
}

export async function draft(id: string) {
  // TODO(write-verbs): save returns { id, collection, doc, state, availableActions }: `staged` is state.changeSet?.source === "review", `draft` is source === "draft", `pendingId` is state.changeSet?.id, `resultingDocument` is doc
  const result = await save({
    data: { collection: 'post', id, doc: { title: 'Draft' } },
  })
  return result.staged
}

export async function newPost(id: string) {
  await save({ data: { collection: 'post', id, create: true, doc: {} } })
  await save({
    data: {
      collection: 'post',
      id: `${id}-copy`,
      doc: { title: 'Copy' },
      create: true,
    },
  })
  return getDocument({ data: { collection: 'post', id } })
}

export async function posts(locale?: string) {
  const all = await list({
    data: { collection: 'post', limit: 20, populate: false },
  })
  // TODO(write-verbs): list reads `locale` as the document locale; the old listing resolved localized fields for it (use localizeDoc on each item)
  const localized = await list({
    data: { collection: 'post', locale, populate: false },
  })
  return [...all.items, ...localized.items]
}

export function approveLegal(id: string) {
  return actOnChange({ data: { id, action: 'approve:legal' } })
}
