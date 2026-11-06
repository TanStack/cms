import {
  findReferences,
  groupDocuments,
  listTranslations,
  populateRelations,
  queryDocumentSummaries,
} from '@tanstack/cms-core/server'
import type { CmsSession, Doc } from '@tanstack/cms-core'

export async function editor(session: CmsSession, doc: Doc) {
  return {
    refs: await findReferences('author', 'ada', undefined, session),
    translations: await listTranslations('post', 'one', session),
    related: await populateRelations('post', doc, session),
    published: await populateRelations('post', doc, { publishedOnly: true }),
    tags: await groupDocuments('tags', {
      collection: 'post',
      publishedOnly: true,
    }),
    list: await queryDocumentSummaries({ collection: 'post', session }),
  }
}
