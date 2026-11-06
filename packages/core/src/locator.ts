/**
 * Locators: the per-locale lookup key behind `get({ collection, locator })`.
 * A locator is a normalized path within its collection (`guides/intro`), or
 * `''` for the collection root. It is unique per collection and locale, and
 * lives in the system namespace next to `id`, never inside `doc`.
 *
 * Client-safe.
 */
import { isLocalizedValue } from './i18n'
import { normalizePublicPrefix } from './lib/public-prefix'
import { getSlugField, normalizeLocator } from './schema'
import type { Collection, Doc } from './schema'

/** What a `LocatorStrategy` derives a locator from. */
export interface LocatorInput {
  collection: Collection
  id: string
  doc: Doc
  /** The locale the locator is for (see `locatorLocales`). */
  locale: string
}

/**
 * How a collection derives its documents' locators
 * (`defineCollection({ locatorStrategy })`). `locate` must be pure, and
 * return a normalized locator (see `normalizeLocator`), `''` for the
 * collection root, or `null` when the document has no locator in `locale`.
 */
export interface LocatorStrategy {
  /** A stable name, e.g. `'slugOrId'`. */
  readonly name: string
  locate: (input: LocatorInput) => string | null
}

/**
 * The default strategy: the slug field's value (the collection's
 * `slugField`, or a field named `slug`), normalized; the id when the
 * document has no slug in that locale. A `nested: true` slug of `/` is the
 * collection root, `''`.
 */
export const slugOrId: LocatorStrategy = {
  name: 'slugOrId',
  locate({ collection, id, doc, locale }) {
    const fieldName = getSlugField(collection) ?? 'slug'
    const raw = doc[fieldName] ?? doc.slug
    const value = isLocalizedValue(raw) ? raw.values[locale] : raw
    if (typeof value !== 'string' || value.trim() === '') return id
    const located = normalizeLocator(value)
    if (located !== '') return located
    const field = collection.fields.find((f) => f.name === fieldName)
    return field?.type === 'slug' && field.nested ? '' : id
  },
}

/** The collection's strategy, `slugOrId` unless it sets `locatorStrategy`. */
export function locatorStrategyOf(collection: Collection): LocatorStrategy {
  return collection.locatorStrategy ?? slugOrId
}

/** The collection's normalized `publicPrefix`, or `null` when unset. */
export function publicPrefixOf(collection: Collection): string | null {
  return collection.publicPrefix === undefined
    ? null
    : normalizePublicPrefix(collection.publicPrefix)
}

/** The public URL of `locator` under `prefix` (both normalized). */
function locatorUrl(prefix: string, locator: string): string {
  if (locator === '') return prefix || '/'
  return `${prefix}/${locator}`
}

/**
 * A document's public URL: the collection's `path`, else the locator under
 * its `publicPrefix` (in the document's own locale), else `null`.
 */
export function documentPath(
  collection: Collection,
  doc: Doc,
  id: string,
): string | null {
  if (collection.path) return collection.path(doc, id)
  const prefix = publicPrefixOf(collection)
  if (prefix === null) return null
  const locale =
    typeof doc.locale === 'string' && doc.locale ? doc.locale : 'en'
  const locator = locatorStrategyOf(collection).locate({
    collection,
    id,
    doc,
    locale,
  })
  return locator === null ? null : locatorUrl(prefix, normalizeLocator(locator))
}

/** Whether `documentPath` can give the collection's documents a URL. */
export function hasDocumentPath(collection: Collection): boolean {
  return Boolean(collection.path) || collection.publicPrefix !== undefined
}
