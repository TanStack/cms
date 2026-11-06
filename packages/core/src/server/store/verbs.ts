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
import { collections } from './internal'
import { queryDocumentsAs } from './query'
import {
  readBySlug,
  readDocumentAs,
  readDocumentWithPendingAs,
  resolveRelationsAs,
  wantsRelations,
} from './read'
import type { AccessContext } from '../access-context'
import type { GetOptions, ListOptions, ListResult, ReadResult } from '../../ops'

/**
 * One document as `ctx` reads it, by `id` or by `locator` (the slug, or the
 * id; leading slashes ignored). A `live` context reads the published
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
  const id =
    bag.id ??
    (await readBySlug(ctx, collection, bag.locator ?? '', false, bag.locale))
      ?.id
  if (id === undefined) return null
  const doc =
    isLiveRead(ctx) || bag.staged === false
      ? await readDocumentAs(ctx, collection, id)
      : (await readDocumentWithPendingAs(ctx, collection, id)).doc
  if (!doc) return null
  const populate = bag.populate
  if (!wantsRelations(populate)) return { id, collection, doc }
  const [relations] = await resolveRelationsAs(
    ctx,
    [{ collection, doc }],
    populate,
  )
  return { id, collection, doc, relations: relations ?? {} }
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
      collection: item.collection,
      doc: item.doc,
      ...(item.relations ? { relations: item.relations } : {}),
    })),
    total: result.total,
    ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
  }
}
