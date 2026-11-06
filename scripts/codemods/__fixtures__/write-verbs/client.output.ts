import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: '/api/cms/v1' })
const posts = cms.collection('post')

export async function load(locale: string) {
  const first = await cms.list({ collection: 'post', limit: 10, populate: false })
  // TODO(write-verbs): list reads `locale` as the document locale; the old listing resolved localized fields for it (use localizeDoc on each item)
  const french = await cms.list({ collection: 'post', locale, populate: false })
  const everything = await cms.list({ collection: 'post', populate: false })
  return [first, french, everything]
}

export async function write(id: string) {
  await cms.save({ collection: 'post', id, doc: { title: 'Hello' }, publish: true })
  // TODO(write-verbs): save returns { id, collection, doc, state, availableActions }: `staged` is state.changeSet?.source === "review", `draft` is source === "draft", `pendingId` is state.changeSet?.id, `resultingDocument` is doc
  const created = await cms.save({ collection: 'page', id: `${id}-page`, doc: {}, create: true })
  await cms.save({ collection: 'page', id: 'about', doc: { title: 'About' }, create: true })
  return created
}

export function trash(id: string) {
  return posts.delete(id)
}
