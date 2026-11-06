import { accessContext, publicContext, findReferencesAs, listTranslationsAs, populateRelationsAs, groupDocumentsAs, queryDocumentSummariesAs } from '@tanstack/cms-core/server'
import type { CmsSession, Doc } from '@tanstack/cms-core'

export async function editor(session: CmsSession, doc: Doc) {
  return {
    refs: await findReferencesAs(accessContext({ session, mode: 'edit' }), 'author', 'ada', undefined),
    translations: await listTranslationsAs(accessContext({ session, mode: 'edit' }), 'post', 'one'),
    related: await populateRelationsAs(accessContext({ session, mode: 'edit' }), 'post', doc),
    published: await populateRelationsAs(publicContext(), 'post', doc),
    tags: await groupDocumentsAs(publicContext(), 'tags', { collection: 'post' }),
    list: await queryDocumentSummariesAs(accessContext({ session, mode: 'edit' }), { collection: 'post' }),
  }
}
