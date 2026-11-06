/**
 * Building the locator index from the documents already stored: once when
 * the adapter first gains the index, and again whenever the config changes
 * how locators are derived. It runs in the engine rather than in a schema
 * migration because only the engine knows each collection's
 * `locatorStrategy` and which slug fields are `localized`.
 *
 * Server-only.
 */
import { cmsLogger, getCmsConfig } from '../config'
import { locatorStrategyOf } from '../locator'
import { getSlugField, isCollectionReadOnly } from '../schema'
import { denormalize } from './indexing'
import { documentLocators } from './locators'
import type { Collection } from '../schema'
import type { DocumentLocator, StorageAdapter } from '../storage/types'

const META_KEY = 'locator_index'

/** Documents that derive the same locator in one collection and locale. */
export interface LocatorDuplicate {
  collection: string
  locale: string
  locator: string
  /** Sorted; the first keeps the locator. */
  ids: Array<string>
}

function writable(): Array<Collection> {
  return Object.values(getCmsConfig().collections).filter(
    (c) => !isCollectionReadOnly(c),
  )
}

/**
 * What the stored index was derived from. A change (a new collection, a
 * `locatorStrategy`, a slug field turned `localized` or `nested`) rebuilds it.
 */
function fingerprint(collections: Array<Collection>): string {
  return JSON.stringify(
    collections
      .map((c) => {
        const slugField = getSlugField(c) ?? 'slug'
        const field = c.fields.find((f) => f.name === slugField)
        return [
          c.name,
          locatorStrategyOf(c).name,
          slugField,
          field?.localized === true,
          field?.type === 'slug' && field.nested === true,
        ]
      })
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  )
}

function report(duplicates: Array<LocatorDuplicate>): string {
  const shown = duplicates
    .slice(0, 20)
    .map(
      (d) =>
        `${d.collection} (${d.locale}) "${d.locator}": ${d.ids.join(', ')}`,
    )
    .join('; ')
  const more =
    duplicates.length > 20 ? ` …and ${duplicates.length - 20} more` : ''
  return `These documents share a locator (their slug, or their id) in the same collection and locale: ${shown}${more}. Each locator goes to the first id listed; the others are still readable by id, and saving one fails until it has a distinct slug. If the slugs are only unique within a scope (a tenant, a version), give the collection a \`locatorStrategy\` that includes it.`
}

/**
 * Fill the adapter's locator index from its stored documents, unless it was
 * already built for this config. Runs on first use of the storage, before
 * seeding. Shared locators are a preflight finding, not a failure: the first
 * id holds each one, the rest are reported, and the site keeps booting, as
 * with `unique` field indexes.
 */
export async function ensureLocatorIndex(
  adapter: StorageAdapter,
): Promise<Array<LocatorDuplicate>> {
  if (adapter.readOnly || !adapter.findDocumentsByLocator) return []
  const collections = writable()
  const want = fingerprint(collections)
  if ((await adapter.getMeta(META_KEY)) === want) return []
  const duplicates: Array<LocatorDuplicate> = []
  await adapter.transaction(async (tx) => {
    for (const collection of collections) {
      const { items } = await tx.queryDocuments({
        collections: [collection.name],
      })
      const rows = [...items].sort((a, b) => a.id.localeCompare(b.id))
      const holders = new Map<string, Array<string>>()
      const kept = new Map<string, Array<DocumentLocator>>()
      for (const row of rows) {
        const mine: Array<DocumentLocator> = []
        for (const held of documentLocators(collection.name, row.id, row.doc)) {
          const key = `${held.locale}\u0000${held.locator}`
          const ids = holders.get(key)
          if (ids) ids.push(row.id)
          else {
            holders.set(key, [row.id])
            mine.push(held)
          }
        }
        kept.set(row.id, mine)
      }
      for (const row of rows) {
        await tx.putDocument(
          {
            collection: collection.name,
            id: row.id,
            doc: row.doc,
            updatedAt: row.updatedAt,
          },
          {
            ...denormalize(collection.name, row.id, row.doc),
            locators: kept.get(row.id) ?? [],
          },
        )
      }
      for (const [key, ids] of holders) {
        if (ids.length < 2) continue
        const [locale = '', locator = ''] = key.split('\u0000')
        duplicates.push({ collection: collection.name, locale, locator, ids })
      }
    }
    await tx.setMeta(META_KEY, want)
  })
  if (duplicates.length)
    cmsLogger().warn(`[tanstack-cms] ${report(duplicates)}`)
  return duplicates
}
