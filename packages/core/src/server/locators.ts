/**
 * Locators on the server: computing a document's locators on write,
 * matching a locator against storage, and the collision rules (unique per
 * collection and locale; a single-segment locator may not be another
 * document's id). The derivation itself is the collection's
 * `LocatorStrategy` (`../locator`).
 *
 * Server-only.
 */
import { contentLocales, getCmsConfig } from '../config'
import { isLocalizedValue } from '../i18n'
import { locatorStrategyOf, slugOrId } from '../locator'
import { getSlugField, normalizeLocator } from '../schema'
import type { Collection, Doc } from '../schema'
import type { DocumentLocator, StorageOps } from '../storage/types'

/** The locale a document's row is indexed under, as `denormalize` sets it. */
export function documentLocale(doc: Doc): string {
  return typeof doc.locale === 'string' && doc.locale ? doc.locale : 'en'
}

/**
 * The locales a document has locators in: every content locale when the
 * slug field is `localized` (one document, one slug per locale), otherwise
 * the document's own locale.
 */
export function locatorLocales(
  collection: Collection,
  doc: Doc,
): Array<string> {
  const slugField = getSlugField(collection) ?? 'slug'
  const field = collection.fields.find((f) => f.name === slugField)
  const i18n = contentLocales()
  if (field?.localized && i18n) return i18n.locales.map((l) => l.code)
  return [documentLocale(doc)]
}

function collectionNamed(name: string): Collection | undefined {
  try {
    return getCmsConfig().collections[name]
  } catch {
    return undefined
  }
}

/**
 * A document's locators, at most one per locale. A trashed document holds
 * none, so its locator is free for another document until it is restored.
 */
export function documentLocators(
  collectionName: string,
  id: string,
  doc: Doc,
): Array<DocumentLocator> {
  if (typeof doc.deletedAt === 'string' && doc.deletedAt) return []
  const collection = collectionNamed(collectionName)
  if (!collection) return []
  const strategy = locatorStrategyOf(collection)
  const out: Array<DocumentLocator> = []
  for (const locale of locatorLocales(collection, doc)) {
    const locator = strategy.locate({ collection, id, doc, locale })
    if (locator === null) continue
    out.push({ locale, locator: normalizeLocator(locator) })
  }
  return out
}

/**
 * The document's locator in `locale` (default: its own locale), or `null`
 * when it has none there.
 */
export function locatorOf(
  collectionName: string,
  id: string,
  doc: Doc,
  locale?: string,
): string | null {
  const collection = collectionNamed(collectionName)
  if (!collection) return null
  const located = locatorStrategyOf(collection).locate({
    collection,
    id,
    doc,
    locale: locale ?? documentLocale(doc),
  })
  return located === null ? null : normalizeLocator(located)
}

/**
 * Whether the slug column and the id find every holder of a locator. Not
 * for a custom strategy, or a localized slug (the column holds the default
 * locale's value).
 */
function slugColumnSuffices(collectionName: string): boolean {
  const collection = collectionNamed(collectionName)
  if (!collection) return true
  if (locatorStrategyOf(collection) !== slugOrId) return false
  const slugField = getSlugField(collection) ?? 'slug'
  return !collection.fields.find((f) => f.name === slugField)?.localized
}

/**
 * The documents holding `locator` without `findDocumentsByLocator`: the
 * slug and id matches, checked against the strategy, or every document of
 * the collection for the root and when the slug column can't tell.
 */
async function scanLocator(
  storage: StorageOps,
  collection: string,
  locator: string,
  locale?: string,
): Promise<Array<{ id: string; locale: string }>> {
  const candidates = new Map<string, Doc>()
  if (locator === '' || !slugColumnSuffices(collection)) {
    const { items } = await storage.queryDocuments({
      collections: [collection],
    })
    for (const row of items) candidates.set(row.id, row.doc)
  } else {
    for (const row of await storage.findDocumentsBySlug(collection, locator))
      candidates.set(row.id, row.doc)
    if (!locator.includes('/')) {
      const row = await storage.getDocument(collection, locator)
      if (row && !row.deletedAt) candidates.set(row.id, row.doc)
    }
  }
  const out: Array<{ id: string; locale: string }> = []
  for (const [id, doc] of candidates) {
    for (const held of documentLocators(collection, id, doc)) {
      if (held.locator !== locator) continue
      if (locale !== undefined && held.locale !== locale) continue
      out.push({ id, locale: held.locale })
    }
  }
  return out
}

/**
 * The documents holding `locator` (normalized) in `collection`, in `locale`
 * or any locale: the default locale first, then by locale code.
 */
export async function locatorMatches(
  storage: StorageOps,
  collection: string,
  locator: string,
  locale?: string,
): Promise<Array<{ id: string; locale: string }>> {
  const normalized = normalizeLocator(locator)
  const found = storage.findDocumentsByLocator
    ? await storage.findDocumentsByLocator(collection, normalized, locale)
    : await scanLocator(storage, collection, normalized, locale)
  const defaultLocale = contentLocales()?.defaultLocale ?? 'en'
  const rank = (l: string) => (l === defaultLocale ? 0 : 1)
  return [...found].sort(
    (a, b) =>
      rank(a.locale) - rank(b.locale) ||
      a.locale.localeCompare(b.locale) ||
      a.id.localeCompare(b.id),
  )
}

/**
 * Collision issues for writing `doc` as `id`: each of its locators must be
 * free in its locale, and a single-segment locator may not be another
 * document's id in the same locale (ids never contain `/`).
 */
export async function locatorIssues(
  storage: StorageOps,
  collection: Collection,
  id: string,
  doc: Doc,
): Promise<Array<{ path: Array<string>; message: string }>> {
  const issues: Array<{ path: Array<string>; message: string }> = []
  const path = [getSlugField(collection) ?? 'slug']
  const where = (locale: string) =>
    contentLocales() ? ` in locale "${locale}"` : ''
  for (const { locale, locator } of documentLocators(
    collection.name,
    id,
    doc,
  )) {
    const matches = await locatorMatches(
      storage,
      collection.name,
      locator,
      locale,
    )
    const taken = matches.find((m) => m.id !== id)
    if (taken) {
      issues.push({
        path,
        message:
          locator === ''
            ? `Another document (${taken.id}) is already the collection root${where(locale)}.`
            : `"${locator}" is already the locator of another document (${taken.id})${where(locale)}.`,
      })
      continue
    }
    if (locator === '' || locator === id || locator.includes('/')) continue
    const other = await storage.getDocument(collection.name, locator)
    if (other && !other.deletedAt && other.locale === locale) {
      issues.push({
        path,
        message: `"${locator}" is the id of another document${where(locale)}; use a different slug.`,
      })
    }
  }
  return issues
}

/** How many `-n` suffixes a generated slug tries before it is left to fail. */
const MAX_SLUG_SUFFIX = 100

/**
 * A slug the engine generated (the slug field was empty in `input`) whose
 * locator is taken gets `-2`, `-3`, … on its last segment, against the
 * committed locators. A slug the writer gave is returned as is, and fails
 * `locatorIssues` if taken.
 */
export async function suffixGeneratedSlug(
  storage: StorageOps,
  collection: Collection,
  id: string,
  input: Record<string, unknown>,
  doc: Doc,
): Promise<Doc> {
  const name = getSlugField(collection) ?? 'slug'
  if (collection.fields.find((f) => f.name === name)?.type !== 'slug')
    return doc
  const given = input[name]
  if ((typeof given === 'string' && given !== '') || isLocalizedValue(given))
    return doc
  const generated = doc[name]
  if (typeof generated !== 'string' || generated === '') return doc
  if (!(await locatorIssues(storage, collection, id, doc)).length) return doc
  for (let n = 2; n <= MAX_SLUG_SUFFIX; n++) {
    const candidate = { ...doc, [name]: `${generated}-${n}` }
    if (!(await locatorIssues(storage, collection, id, candidate)).length)
      return candidate
  }
  return doc
}
