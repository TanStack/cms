/**
 * The document checks the schema alone decides. The server's write path runs
 * them on every write, and form validation in the browser runs the same
 * functions, so the two can't disagree.
 */
import { contentLocales } from '../config'
import { isLocalizedValue, primaryLocaleValue } from '../i18n'
import {
  blockTypeMap,
  fillDerivedFields,
  isFieldVisible,
  schemaFor,
} from '../schema'
import type { Collection, Doc, Field, JsonValue } from '../schema'

/** A failed check: the value's path from the document root, and why. */
export interface SchemaIssue {
  path: Array<string>
  message: string
}

/** A field's value somewhere in a document. */
export interface FieldValueVisit {
  field: Field
  value: JsonValue | undefined
  path: Array<string>
}

/** Whether a value counts as "empty" for a `required` check. */
export function isEmptyFieldValue(v: JsonValue | undefined): boolean {
  if (v === undefined || v === null || v === '') return true
  if (Array.isArray(v)) return v.length === 0
  return false
}

/**
 * Every field value a document shows, at any depth (groups, array items,
 * blocks), parents before their sub-fields. A field hidden by `showWhen` is
 * skipped with everything under it. A localized value is its default
 * locale's entry: a missing translation falls back on read.
 */
export function visibleFieldValues(
  fields: ReadonlyArray<Field>,
  doc: Record<string, unknown> | undefined,
): Array<FieldValueVisit> {
  const out: Array<FieldValueVisit> = []
  const walk = (
    list: ReadonlyArray<Field>,
    value: Record<string, unknown> | undefined,
    path: Array<string>,
  ): void => {
    for (const f of list) {
      if (f.showWhen && !isFieldVisible(f, value as Doc | undefined)) continue
      let v = value?.[f.name] as JsonValue | undefined
      const at = [...path, f.name]
      if (f.localized && isLocalizedValue(v)) {
        v = primaryLocaleValue(v, contentLocales()?.defaultLocale ?? 'en') as
          | JsonValue
          | undefined
      }
      out.push({ field: f, value: v, path: at })
      if (f.type === 'group' && f.fields && v && typeof v === 'object') {
        walk(f.fields, v as Record<string, unknown>, at)
      }
      if (f.type === 'array' && f.fields && Array.isArray(v)) {
        for (const [i, item] of v.entries()) {
          walk(f.fields, item as Record<string, unknown>, [...at, String(i)])
        }
      }
      if (f.type === 'blocks' && Array.isArray(v)) {
        const types = blockTypeMap()
        for (const [i, block] of v.entries()) {
          if (!block || typeof block !== 'object' || Array.isArray(block))
            continue
          const b = block as Record<string, unknown>
          const typeName =
            typeof b._type === 'string'
              ? b._type
              : typeof b.type === 'string'
                ? b.type
                : undefined
          const bt = typeName ? types[typeName] : undefined
          if (bt) walk(bt.fields, b, [...at, String(i)])
        }
      }
    }
  }
  walk(fields, doc, [])
  return out
}

/**
 * `required` on a visible conditional field. The Zod schema relaxes it,
 * because only the sibling values decide whether the field is shown.
 */
export function conditionalRequiredIssue(
  visit: FieldValueVisit,
): SchemaIssue | undefined {
  const { field, value, path } = visit
  if (!field.showWhen || field.required !== true) return undefined
  if (!isEmptyFieldValue(value)) return undefined
  return { path, message: `${field.label} is required` }
}

/**
 * What the server's schema checks report for a document: types, `required`,
 * `min`/`max`, formats (slug, email, url, color), options, and `required` on
 * visible conditional fields, after the same derived-field fill (a slug from
 * its source field). The rules only the server can run aren't here: custom
 * `validate`, relation targets, `unique`, hooks, and access.
 */
export function schemaIssues(
  collection: Collection,
  doc: Record<string, unknown>,
): Array<SchemaIssue> {
  const filled = fillDerivedFields(collection, doc)
  const parsed = schemaFor(collection).safeParse(filled)
  const issues: Array<SchemaIssue> = parsed.success
    ? []
    : parsed.error.issues.map((i) => ({
        path: i.path.map(String),
        message: i.message,
      }))
  const checked = parsed.success ? (parsed.data as Doc) : filled
  for (const visit of visibleFieldValues(collection.fields, checked)) {
    const issue = conditionalRequiredIssue(visit)
    if (issue) issues.push(issue)
  }
  return issues
}
