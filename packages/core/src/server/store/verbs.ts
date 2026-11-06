/**
 * The canonical read verbs, `getAs` and `listAs`. Their bags are the
 * registry's (`getInput`, `listInput` in `../../ops`), parsed here so every
 * transport gets the same defaults and limits. What the reader sees comes
 * from the access context alone.
 *
 * Server-only.
 */
import { getInput, listInput, validateWithStandardSchema } from '../../ops'
import { canReadCollection, isLiveRead } from '../access-context'
import { locatorMatches, locatorOf } from '../locators'
import { getStorage } from '../storage'
import { collections } from './internal'
import { queryDocumentsAs } from './query'
import {
  readDocumentAs,
  readDocumentWithPendingAs,
  resolveRelationsAs,
  wantsRelations,
} from './read'
import type { AccessContext } from '../access-context'
import type { GetOptions, ListOptions, ListResult, ReadResult } from '../../ops'

/**
 * One document as `ctx` reads it, by `id` or by `locator`: the collection's
 * locator index (`slugOrId` by default: the slug, or the id of a document
 * without one; `''` or `/` is the collection root), in `locale` when given,
 * otherwise the default locale first. A `live` context reads the published
 * version; `preview` and `edit` read the working copy, with staged changes
 * overlaid. `null` when the document is missing or `ctx` can't see it; the
 * returned document is redacted for `ctx`. Relations are populated unless
 * `populate` is `false` (see `resolveRelationsAs`).
 */
export async function getAs(
  ctx: AccessContext,
  options: GetOptions,
): Promise<ReadResult | null> {
  const bag = await validateWithStandardSchema(getInput, options)
  const { collection } = bag
  if (!collections()[collection] || !canReadCollection(ctx, collection))
    return null
  const candidates: Array<{ id: string; locale?: string }> =
    bag.id !== undefined
      ? [{ id: bag.id, locale: bag.locale }]
      : await locatorMatches(
          await getStorage(),
          collection,
          bag.locator ?? '',
          bag.locale,
        )
  const tried = new Set<string>()
  for (const { id, locale } of candidates) {
    if (tried.has(id)) continue
    tried.add(id)
    const doc =
      isLiveRead(ctx) || bag.staged === false
        ? await readDocumentAs(ctx, collection, id)
        : (await readDocumentWithPendingAs(ctx, collection, id)).doc
    if (!doc) continue
    const locator = locatorOf(collection, id, doc, locale)
    const populate = bag.populate
    if (!wantsRelations(populate)) return { id, locator, collection, doc }
    const [relations] = await resolveRelationsAs(
      ctx,
      [{ collection, doc }],
      populate,
    )
    return { id, locator, collection, doc, relations: relations ?? {} }
  }
  return null
}

/**
 * One page of the documents `ctx` may read, in one collection or across
 * every collection `ctx` may read. Filtering or sorting on a field `ctx` may
 * not read is `FORBIDDEN`; documents are redacted for `ctx`. Each item's
 * relations are populated unless `populate` is `false`, with one storage
 * read per target collection for the whole page.
 */
export async function listAs(
  ctx: AccessContext,
  options: ListOptions = {},
): Promise<ListResult> {
  const bag = await validateWithStandardSchema(listInput, options)
  const result = await queryDocumentsAs(ctx, {
    collection: bag.collection,
    locale: bag.locale,
    where: bag.where,
    sort: bag.sort,
    limit: bag.limit,
    offset: bag.offset,
    cursor: bag.cursor,
    populate: bag.populate,
  })
  return {
    items: result.items.map((item) => ({
      id: item.id,
      locator: locatorOf(item.collection, item.id, item.doc, bag.locale),
      collection: item.collection,
      doc: item.doc,
      ...(item.relations ? { relations: item.relations } : {}),
    })),
    total: result.total,
    ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
  }
}
