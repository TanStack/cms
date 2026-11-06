import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: '/api/cms/v1' })
const posts = cms.collection('post')

export async function load(locale: string) {
  const first = await cms.collection('post').published({ limit: 10 })
  const french = await posts.published({ locale })
  const everything = await posts.published()
  return [first, french, everything]
}

export async function write(id: string) {
  await posts.save(id, { title: 'Hello' }, { publish: true })
  const created = await cms.collection('page').create(`${id}-page`)
  await cms.collection('page').create('about', { title: 'About' })
  return created
}

export function trash(id: string) {
  return posts.delete(id)
}
