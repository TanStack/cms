import {
  actOnChange,
  createDoc,
  getDocument,
  listPublishedDocuments,
  saveDoc,
} from '@tanstack/cms-api/start'

export async function publishTitle(id: string, title: string) {
  await saveDoc({
    data: { collection: 'post', id, doc: { title }, publish: true },
  })
}

export async function draft(id: string) {
  const result = await saveDoc({
    data: { collection: 'post', id, doc: { title: 'Draft' } },
  })
  return result.staged
}

export async function newPost(id: string) {
  await createDoc({ data: { collection: 'post', id } })
  await createDoc({
    data: {
      collection: 'post',
      id: `${id}-copy`,
      doc: { title: 'Copy' },
    },
  })
  return getDocument({ data: { collection: 'post', id } })
}

export async function posts(locale?: string) {
  const all = await listPublishedDocuments({
    data: { collection: 'post', limit: 20 },
  })
  const localized = await listPublishedDocuments({
    data: { collection: 'post', locale },
  })
  return [...all.items, ...localized.items]
}

export function approveLegal(id: string) {
  return actOnChange({ data: { id, action: 'approve:legal' } })
}
