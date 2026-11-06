import { save } from '@tanstack/cms-api/start'

declare const db: { collection: (name: string) => { save: (doc: unknown) => void } }

export async function keep(id: string) {
  await save({ data: { collection: 'post', id, doc: { title: 'Kept' } } })
  db.collection('posts', 'extra').save({ id })
  return 'save_document'
}
export const reserved = { name: 'constructor', other: ['toString'] }
