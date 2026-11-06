import type { RegisteredCollections, RegisteredDoc } from './config'
import type { Relations } from './ops'
import type { Collection, Doc } from './schema'

type FieldsOf<C extends string> = C extends keyof RegisteredCollections
  ? RegisteredCollections[C] extends Collection
    ? RegisteredCollections[C]['fields'][number]
    : never
  : never

type RelatedField<C extends string, P extends string> = Extract<
  FieldsOf<C>,
  { name: P; type: 'relation' | 'asset' }
>

/**
 * What `related(result, path)` returns: for a top-level relation field of a
 * registered collection, the target's document type (an array for
 * `many: true`); for a nested path (`blocks.2.author`) or an unregistered
 * app, any related document. `null` when the path wasn't populated, or the
 * target is missing or hidden.
 */
export type RelatedAt<C extends string, P extends string> = [
  RelatedField<C, P>,
] extends [never]
  ? Doc | Array<Doc> | null
  : RelatedField<C, P> extends { collection: infer T extends string }
    ? RelatedField<C, P> extends { many: true }
      ? Array<RegisteredDoc<T>> | null
      : RegisteredDoc<T> | null
    : RelatedField<C, P> extends { many: true }
      ? Array<Doc> | null
      : Doc | null

/** The paths `related` suggests for `C`: its top-level relation fields. */
export type RelationPath<C extends string> =
  | Extract<FieldsOf<C>, { type: 'relation' | 'asset' }>['name']
  | (string & {})

/**
 * The related document(s) at `path` of a populated `get`/`list` result,
 * typed from the registered collection:
 *
 * ```ts
 * const post = await client.get({ collection: 'post', locator: 'hello' })
 * const author = post && related(post, 'author') // Author | null
 * ```
 *
 * Paths are relation field paths as `relations` keys them (`author`,
 * `seo.image`, `blocks.2.author`).
 */
export function related<C extends string, P extends RelationPath<C>>(
  result: { collection: C; relations?: Relations },
  path: P,
): RelatedAt<C, P> {
  return (result.relations?.[path] ?? null) as RelatedAt<C, P>
}
