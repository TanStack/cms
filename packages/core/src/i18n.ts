/**
 * Field-level localization: per-field value maps keyed by locale, plus the
 * locale fallback chain used on read.
 *
 * Two layers of i18n coexist in this engine, and they are independent:
 *
 *   - **Document-level** (`locale` / `translationOf` / `translations` system
 *     fields): a whole document has one locale and links to sibling documents
 *     that translate it. One row per locale. See `schema.ts` and
 *     `list_translations`. Unchanged by this module.
 *
 *   - **Field-level** (this module): a single document holds translations of
 *     individual fields inline. A field opts in with `localized: true`; its
 *     stored value becomes a `LocalizedValue` — a tagged per-locale map — while
 *     non-localized fields stay single-valued. One row, many locales, resolved
 *     on read.
 *
 * Pick document-level translation when locales diverge structurally (different
 * blocks, different publish state, separate review); pick field-level when the
 * document's shape is the same everywhere and only the copy changes. They can
 * be mixed in one collection.
 *
 * The stored shape is a plain, serializable object so every storage adapter
 * round-trips it without special-casing. Reads resolve it down to one value
 * for a requested locale (walking the fallback chain), so `InferDoc` — and the
 * public API — still sees a single value per field.
 *
 * Client-safe: plain data and functions, no server imports.
 */
import { contentLocales } from './config'
import type { CmsLocale } from './config'
import type { Field, JsonValue } from './schema'

/** Marker key identifying a stored per-locale value map. */
export const LOCALIZED_MARKER = '_i18n' as const

/**
 * The stored shape of a `localized: true` field: a tagged map of locale code to
 * value. The marker disambiguates it from an ordinary `group`/`json` object.
 *
 * Structurally a `JsonValue` object (serializable, index-signature compatible)
 * so it round-trips through storage and flows through the `JsonValue`-typed
 * read/write paths without casts.
 */
export type LocalizedValue = {
  _i18n: true
  /** Locale code → value for that locale. Missing locales fall back on read. */
  values: Record<string, JsonValue>
} & { [key: string]: JsonValue }

/** Whether a field opts into per-locale values. */
export function isLocalizedField(field: Field): boolean {
  return field.localized === true
}

/** Whether a stored value is a `LocalizedValue` map (duck-typed on the marker). */
export function isLocalizedValue(value: unknown): value is LocalizedValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { _i18n?: unknown })._i18n === true &&
    typeof (value as { values?: unknown }).values === 'object' &&
    (value as { values?: unknown }).values !== null
  )
}

/** Wrap a per-locale map in the tagged `LocalizedValue` shape. */
export function makeLocalizedValue(
  values: Record<string, JsonValue>,
): LocalizedValue {
  return { _i18n: true, values } as LocalizedValue
}

/**
 * The parent tags of a BCP-47 locale, most to least specific, e.g.
 * `en-GB-oed → ['en-GB', 'en']`. Used to derive a default fallback when a
 * locale declares none of its own.
 */
function parentTags(locale: string): Array<string> {
  const parts = locale.split('-')
  const out: Array<string> = []
  for (let i = parts.length - 1; i > 0; i--) {
    out.push(parts.slice(0, i).join('-'))
  }
  return out
}

/**
 * The ordered list of locales to try when resolving `locale`, most preferred
 * first, ending at `defaultLocale`:
 *
 *   1. the requested locale itself;
 *   2. its configured `fallback` (a code or ordered list), transitively;
 *   3. otherwise its BCP-47 parent tags (`en-GB → en`);
 *   4. the default locale, always last.
 *
 * Duplicates are removed keeping the first occurrence. Works without an `i18n`
 * config: it still returns `[locale]` (plus parents), so callers need no guard.
 */
export function localeFallbackChain(
  requested: string,
  config?: {
    locales: ReadonlyArray<CmsLocale>
    defaultLocale: string
  },
): Array<string> {
  const i18n = config ?? contentLocales()
  const byCode = new Map<string, CmsLocale>(
    (i18n?.locales ?? []).map((l) => [l.code, l]),
  )
  const chain: Array<string> = []
  const seen = new Set<string>()
  const push = (code: string) => {
    if (code && !seen.has(code)) {
      seen.add(code)
      chain.push(code)
    }
  }
  const visit = (code: string): void => {
    if (seen.has(code)) return
    push(code)
    const locale = byCode.get(code)
    const configured = locale?.fallback
    if (configured !== undefined) {
      const list = Array.isArray(configured) ? configured : [configured]
      for (const next of list) visit(next)
      return
    }
    // No explicit fallback: walk the BCP-47 parents (en-GB → en).
    for (const parent of parentTags(code)) {
      if (byCode.size === 0 || byCode.has(parent)) visit(parent)
    }
  }
  visit(requested)
  if (i18n) push(i18n.defaultLocale)
  return chain
}

/**
 * Resolve a stored field value for `locale`. For a `LocalizedValue`, walk the
 * fallback chain and return the first locale present in the map (falling back
 * to any value if the chain misses entirely); otherwise return the value as-is.
 */
export function resolveLocalizedValue(
  value: JsonValue,
  locale: string,
  config?: {
    locales: ReadonlyArray<CmsLocale>
    defaultLocale: string
  },
): JsonValue {
  if (!isLocalizedValue(value)) return value
  const { values } = value
  for (const code of localeFallbackChain(locale, config)) {
    if (code in values) return values[code] as JsonValue
  }
  // Nothing in the chain matched: return the first stored value, if any.
  const first = Object.keys(values)[0]
  return first !== undefined ? (values[first] as JsonValue) : null
}

/**
 * The value a localized field should validate and index against: its default
 * (primary) locale. Non-default locales are not required — a missing one falls
 * back on read — so only the default locale carries the field's `required` and
 * format rules. A non-localized value passes through unchanged.
 */
export function primaryLocaleValue(
  value: JsonValue,
  defaultLocale: string,
): JsonValue {
  if (!isLocalizedValue(value)) return value
  return defaultLocale in value.values
    ? (value.values[defaultLocale] as JsonValue)
    : null
}

/**
 * Resolve every `localized` field on a document to a single value for
 * `locale`, leaving non-localized fields untouched. Shallow: it resolves
 * top-level localized fields (the supported opt-in surface) and returns a new
 * document; the input is not mutated.
 */
export function resolveDocumentLocale(
  fields: ReadonlyArray<Field>,
  doc: Record<string, JsonValue>,
  locale: string,
  config?: {
    locales: ReadonlyArray<CmsLocale>
    defaultLocale: string
  },
): Record<string, JsonValue> {
  let changed = false
  const out: Record<string, JsonValue> = { ...doc }
  for (const field of fields) {
    if (!isLocalizedField(field)) continue
    const current = doc[field.name]
    if (!isLocalizedValue(current)) continue
    out[field.name] = resolveLocalizedValue(current, locale, config)
    changed = true
  }
  return changed ? out : doc
}
