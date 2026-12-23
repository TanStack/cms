/**
 * Schema-as-code. The field system: collections and block types are described
 * as lists of field descriptors, and everything else is derived from them:
 *   - the Zod schema (form validation + the agent's structured output)
 *   - the admin form + block editor (one input per field, by `type`)
 *   - the public renderer (one component per block type)
 *   - the agent/MCP tool schemas
 *
 * This module is the engine's type system; the actual content model (which
 * collections, which block palette) is injected per-app via `defineCms` and
 * read here through `getCmsConfig()`. A page's body is a `blocks` field: an
 * ordered list of typed blocks. A block type is just a named field-group, so
 * the same machinery that renders a collection form renders a block's fields.
 *
 * Apps add field types with `defineFieldType()` (registered through
 * `defineCms({ fieldTypes })`) and block types by appending to `blockTypes`.
 */
import { z } from 'zod'
import { contentLocales, getCmsConfig } from './config'
import { isLocalizedValue } from './i18n'
import type { CollectionAccess, FieldAccess } from './lib/access'
import type { AccessContext } from './lib/access-context'
import type { CmsSession } from './lib/auth'
import type { LocatorStrategy } from './locator'
import type { StorageAdapter, StorageOps } from './storage/types'
import type { AnyDocumentStateStrategy } from './document-state'
import { isBuiltInFieldType } from './lib/authoring'

export {
  defineBlock,
  defineCollection,
  defineFieldType,
  isBuiltInFieldType,
} from './lib/authoring'

/** The field types the engine and admin ship with. */
export type BuiltInFieldType =
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'number'
  | 'boolean'
  | 'image'
  | 'asset'
  | 'blocks'
  | 'select'
  | 'multiselect'
  | 'relation'
  | 'date'
  | 'datetime'
  | 'json'
  | 'slug'
  | 'email'
  | 'url'
  | 'color'
  | 'richtext'
  | 'group'
  | 'array'

/**
 * Value types of custom field types, for `InferDoc`. Augment it next to
 * `defineFieldType()`:
 *
 * ```ts
 * declare module '@tanstack/cms-core' {
 *   interface CustomFieldTypes {
 *     rating: number
 *   }
 * }
 * ```
 */
// oxlint-disable-next-line no-empty-interface -- module augmentation target
export interface CustomFieldTypes {}

/** A built-in field type, or the name of one registered with `defineFieldType()`. */
export type FieldType =
  | BuiltInFieldType
  | Extract<keyof CustomFieldTypes, string>
  | (string & {})

/**
 * Props a custom field input receives in the admin editor. The components are
 * bound per framework (`defineRenderers({ inputs, fieldTypes })` in
 * `@tanstack/cms-ui-react`).
 */
export interface FieldInputProps {
  field: Field
  value: JsonValue
  onChange: (value: JsonValue) => void
  /** True when the value differs from the saved document. */
  changed: boolean
  /** True when the session can't change this field (field `access.write`, or no write access to the document). */
  disabled?: boolean
}

/** Props a list-cell component receives in the admin content list. */
export interface FieldCellProps {
  field: Field
  value: JsonValue
}

/**
 * A custom field type: how values are validated and defaulted on the server,
 * and how agents are told to fill it. Data only: its admin input and list
 * cell are bound per framework (`defineRenderers({ fieldTypes: { [name]:
 * { input, cell } } })` in `@tanstack/cms-ui-react`). Without an input the
 * admin shows a JSON editor; without a cell, the value as text.
 */
export interface FieldTypeDefinition<TName extends string = string> {
  name: TName
  /** Value schema. Receives the field so options like `min`/`max` apply. */
  schema: (field: Field) => z.ZodTypeAny
  /** Default for new documents when the field has no `defaultValue`. Default `null`. */
  defaultValue?: JsonValue | ((field: Field) => JsonValue)
  /** Appended to the field's description for forms and agent tool schemas. */
  hint?: string
}

/** Custom field types registered on the CMS, keyed by name. */
export function fieldTypeDefinitions(): Record<string, FieldTypeDefinition> {
  let defs: ReadonlyArray<FieldTypeDefinition> = []
  try {
    defs = getCmsConfig().fieldTypes ?? []
  } catch {
    // config not registered
  }
  return Object.fromEntries(defs.map((d) => [d.name, d]))
}

/** The registered definition for a custom field type, if any. */
export function getFieldTypeDefinition(
  type: string,
): FieldTypeDefinition | undefined {
  return isBuiltInFieldType(type) ? undefined : fieldTypeDefinitions()[type]
}

function customFieldType(field: Field): FieldTypeDefinition {
  const def = getFieldTypeDefinition(field.type)
  if (!def) {
    throw new Error(
      `Unknown field type "${field.type}" on field "${field.name}". ` +
        'Register it with defineCms({ fieldTypes: [defineFieldType(...)] }).',
    )
  }
  return def
}

export type FieldOption = string | { value: string; label: string }

export interface NormalizedFieldOption {
  value: string
  label: string
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | { [key: string]: JsonValue }
  | Array<JsonValue>

/**
 * Broad class of an asset's bytes. A superset of the uploader's `MediaKind`
 * (`image | video | audio | doc`) with a catch-all `file`, so the `asset`
 * collection generalizes the media subsystem to arbitrary blobs. Kept here
 * (client-safe) so `Field.kinds` and the asset collection need no server import.
 */
export type AssetMediaKind = 'image' | 'video' | 'audio' | 'doc' | 'file'

/**
 * A declarative visibility condition for a field: the field is shown only when
 * a *sibling* field (resolved within the same scope — the collection root, the
 * enclosing `group` object, or the current `array` item) matches. Prefer the
 * declarative shape; it stays serializable and keeps full type inference.
 *
 * Exactly the matching rule(s) you set apply; when both `equals` and `oneOf`
 * are given, the field is visible when *either* matches.
 */
export interface FieldCondition {
  /** Name of the sibling field to test, within the same scope. */
  field: string
  /** Visible when the sibling value strictly equals this. */
  equals?: JsonValue
  /** Visible when the sibling value is one of these. */
  oneOf?: ReadonlyArray<JsonValue>
}

/** Optional search metadata; structurally compatible with @tanstack/search-core. */
export type FieldFacet =
  | true
  | { type: 'exact' }
  | { type: 'range'; buckets?: ReadonlyArray<number>; quantiles?: number }
  | { type: 'hierarchy'; separator?: string }

export interface Field {
  name: string
  label: string
  type: FieldType
  facet?: FieldFacet
  /** Allowed options for `select` and `multiselect` fields. */
  options?: ReadonlyArray<FieldOption>
  /** Target collection name for `relation` fields. */
  collection?: string
  /** If true on a `relation` or `asset` field, stores an array of target document IDs. */
  many?: boolean
  /**
   * `asset` fields only: narrow the picker to these media kinds (e.g.
   * `['image']` for an image-only picker). When omitted, any kind is allowed.
   */
  kinds?: ReadonlyArray<AssetMediaKind>
  /** Whether the field is required. When explicitly `false`, scalar fields become optional with a default. */
  required?: boolean
  /**
   * Store a per-locale value map (field-level localization) instead of a single
   * value. Requires `defineCms({ i18n })`. The admin edits one locale at a time
   * and reads resolve the requested locale through the fallback chain; the
   * resolved value keeps the field's normal type, so `InferDoc` is unchanged.
   * `required` and format rules apply to the default locale only.
   */
  localized?: boolean
  /** Explicit default value for new documents/blocks. */
  defaultValue?: JsonValue
  /** Optional description appended to the schema description for forms and AI tools. */
  description?: string
  /** Sub-fields for `group` (one nested object) and `array` (a list of nested objects) fields. */
  fields?: Array<Field>
  /** Restrict who can see / change this field in the admin and API. */
  access?: FieldAccess
  /** `slug` fields: the field to generate from when empty (default: the collection's `titleField`). */
  from?: string
  /**
   * `slug` fields: allow nested slugs, `guides/widgets`. Each `/`-separated
   * segment is lowercase-kebab-case; leading, trailing and doubled `/` are
   * ignored, and `/` alone is the collection root (the home page).
   */
  nested?: boolean
  /** Lower bound: the value for `number`, the length for text, the item count for lists. */
  min?: number
  /** Upper bound, with the same meaning as `min`. */
  max?: number
  /** Reject a value that another document in the collection already has. */
  unique?: boolean
  /** Create a database index on this top-level field for fast filtering and sorting. */
  index?: boolean
  /**
   * Extra validation, run on the server before every save: any Standard
   * Schema (zod, valibot, arktype…), or a function returning an error message
   * (or nothing when the value is fine).
   */
  validate?: FieldValidator
  /**
   * Name of the admin editor input for this one field, overriding its type's
   * input: a key of `inputs` in the app's renderers
   * (`defineRenderers({ inputs: { [name]: Component } })` in
   * `@tanstack/cms-ui-react`).
   */
  input?: string
  /**
   * `markdown` / `textarea` / `richtext` fields: show an "Insert media" control
   * in the editor to upload or pick images and videos and embed them in the
   * body. Images embed as `![alt](url)`; videos as `![alt](url.mp4)`, which the
   * renderer turns into a `<video controls>` element.
   */
  media?: boolean
  /**
   * Show this field only when a sibling field matches `showWhen`. A hidden
   * field is not rendered in the admin form and is not validated: its
   * `required`, `validate`, and bounds never block a save while it is hidden,
   * and its stored value is left as-is (not cleared). See `isFieldVisible`.
   */
  showWhen?: FieldCondition
}

type MaybePromise<T> = T | Promise<T>

/** One validation failure, matching the Standard Schema v1 issue shape. */
export interface StandardSchemaV1Issue {
  readonly message: string
  readonly path?: ReadonlyArray<PropertyKey | { key: PropertyKey }>
}

/** The result of `~standard.validate`: either a parsed value or issues. */
export type StandardSchemaV1Result<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardSchemaV1Issue> }

/**
 * The Standard Schema v1 interface (https://standardschema.dev), generic over
 * the schema's input and parsed output types. Any Standard Schema validator
 * (zod v4, valibot, arktype, …) satisfies it, so the engine can validate
 * without depending on a specific library. The non-generic `StandardSchemaV1Like`
 * alias below is kept for existing call sites.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) => MaybePromise<StandardSchemaV1Result<Output>>
    readonly types?: {
      readonly input: Input
      readonly output: Output
    }
  }
}

/** The inferred input (pre-parse) type of a Standard Schema. */
export type InferStandardInput<S extends StandardSchemaV1> = NonNullable<
  S['~standard']['types']
>['input']

/** The inferred output (parsed) type of a Standard Schema. */
export type InferStandardOutput<S extends StandardSchemaV1> = NonNullable<
  S['~standard']['types']
>['output']

/**
 * The subset of the Standard Schema v1 interface the engine uses. Alias of the
 * generic {@link StandardSchemaV1} with its defaults, kept so existing call
 * sites (field validators, …) keep their names.
 */
export type StandardSchemaV1Like = StandardSchemaV1<
  /* Input */ unknown,
  unknown
>

export type FieldValidatorFn = (
  value: JsonValue | undefined,
  ctx: { doc: Doc; id: string; collection: string },
) => MaybePromise<string | true | null | undefined | void>

export type FieldValidator = StandardSchemaV1Like | FieldValidatorFn

export type Block = { _type: string } & { [key: string]: JsonValue }

export type Doc = { [key: string]: JsonValue }

/**
 * A block type: its `_type`, label, and fields. Data only; renderers are
 * bound per framework (`defineRenderers({ blocks })` in `@tanstack/cms-ui-react`).
 */
export interface BlockType {
  type: string
  label: string
  fields: Array<Field>
}

/**
 * What a pre-commit mutating hook receives. Generic over the collection's
 * inferred document type (`TDoc`); defaults to the loose `Doc` so bare
 * `ChangeHookArgs` keeps its original meaning.
 */
export interface ChangeHookArgs<TDoc = Doc> {
  doc: TDoc
  id: string
  operation: 'create' | 'update'
  actor: string
  /** `afterChange` only: the writer's session, when the write carried one. */
  session?: CmsSession
}

/** What a delete hook receives. */
export interface DeleteHookArgs {
  id: string
  actor: string
  /** `afterDelete` only: the writer's session, when the delete carried one. */
  session?: CmsSession
}

/** What a `postRead` hook receives. */
export interface ReadHookArgs<TDoc = Doc> {
  doc: TDoc
  id: string
  /** The context the document is being read with. */
  access: AccessContext
}

/** What a transaction-scoped hook receives before live changes commit. */
export interface BeforeCommitHookArgs<TDoc = Doc> {
  /** The live document before the write, or `null` when this is a create. */
  before: Readonly<TDoc> | null
  /** The live document after the write, or `null` when this is a delete. */
  after: Readonly<TDoc> | null
  id: string
  /** The actor attributed to the commit. */
  actor: string
  /** The transaction that will write the document. Use it for consistent reads and locks. */
  tx: StorageOps
}

/**
 * Collection lifecycle hooks. `preValidate` and `postValidate` run before the
 * write transaction. `beforeCommit` runs inside the transaction before its
 * live changes commit and can veto them. The post-commit announcement
 * ("we won the game!") is an event: side effects that can be slow, call the
 * network, or fail belong in a durable event handler (`defineEventHandler`).
 *
 * Every hook may be async; the engine awaits it. Keep each one under about
 * 50ms: outside production the engine warns once per hook that takes longer.
 */
export interface CollectionHooks<TDoc = Doc> {
  /**
   * Before live document changes commit, inside the same storage transaction. The
   * hook receives the previously live document and proposed live document
   * (`after` is `null` for a delete). It may read or lock through `tx` and
   * veto by throwing. It must not mutate documents or perform external side
   * effects.
   *
   * This runs for direct commits, approvals, scheduled publication, release
   * activation and rollback, and deletes. Release hooks run after all documents
   * in that release have their proposed live values in the transaction. Staging
   * a change does not run it.
   * Raw imports, seeding, migrations and direct adapter writes bypass lifecycle
   * hooks, as they do the existing validation hooks.
   */
  beforeCommit?: (args: BeforeCommitHookArgs<TDoc>) => MaybePromise<void>
  /**
   * Before Zod validation; may normalize raw input, fill defaults, slugify.
   * Return a (partial) doc to merge, or mutate in place.
   */
  preValidate?: (args: ChangeHookArgs<TDoc>) => MaybePromise<Doc | void>
  /**
   * After Zod validation, before the write transaction; derive fields. The
   * returned doc is re-validated with Zod before it is written.
   */
  postValidate?: (args: ChangeHookArgs<TDoc>) => MaybePromise<Doc | void>
  /**
   * Runs synchronously after a commit, with the committed document.
   *
   * @deprecated Post-commit work is an event, not a hook. Use a durable
   * handler on `document.created` / `document.updated`:
   * `defineEventHandler` in `defineCms({ eventHandlers })`. Removed before 1.0.
   */
  afterChange?: (args: ChangeHookArgs<TDoc>) => MaybePromise<void>
  /**
   * After a read, before the response; transforms the response only, never
   * stored. `access` is the reading context (who reads, in which mode), so a
   * hook can tailor the response without reaching for the request.
   */
  postRead?: (args: ReadHookArgs<TDoc>) => MaybePromise<Doc | void>
  /** Before a delete transaction; throw to veto. */
  preDelete?: (args: DeleteHookArgs) => MaybePromise<void>
  /**
   * Runs synchronously after a delete commits.
   *
   * @deprecated Post-commit work is an event, not a hook. Use a durable
   * handler on `document.deleted`: `defineEventHandler` in
   * `defineCms({ eventHandlers })`. Removed before 1.0.
   */
  afterDelete?: (args: DeleteHookArgs) => MaybePromise<void>
}

/** One step in a collection's data migrations (`Collection.migrations`). */
export interface ContentMigration {
  /** A positive integer, unique within the collection. Steps run in ascending order. */
  version: number
  /** Shown by `tanstack-cms migrate --status`. */
  description?: string
  /**
   * Return the document in the new shape. Runs on reads of older documents
   * as well as during `migrate`, so it must be pure: no I/O or side effects.
   */
  up: (doc: Doc, ctx: { collection: string; id: string }) => MaybePromise<Doc>
}

/**
 * A content collection. Generic over its inferred document type (`TDoc`) so a
 * collection built with {@link defineCollection} threads the shape derived from
 * its `fields` into the `hooks` and `path` callbacks. `TDoc` defaults to the
 * loose `Doc` (`Record<string, JsonValue>`), so a bare `Collection` keeps
 * working everywhere it is referenced today (the `collections` registry,
 * `schemaFor`, the server store, other packages, …) with no change.
 */
export interface Collection<TDoc = Doc> {
  /** Fields used by the optional search adapter, independent of the admin UI. */
  search?: { fields: ReadonlyArray<string> }
  name: string
  label: string
  /** Field used as the row title in lists. */
  titleField: string
  /** Optional field name used for URL slugs (falls back to a field named `slug`). */
  slugField?: string
  /**
   * How a document's locator (the lookup key behind `get({ locator })`) is
   * derived. Default `slugOrId`: the slug, or the id when there is none.
   */
  locatorStrategy?: LocatorStrategy
  /** Optional field name used for the block array body (falls back to the first `blocks` field). */
  blocksField?: string
  /**
   * Featured image for cards, on-page editing, and the social/OpenGraph image.
   * Defaults to the first `image` field.
   */
  imageField?: string
  /** Short summary for cards, on-page editing, and meta descriptions. No default. */
  summaryField?: string
  /** Author name shown as a byline and in JSON-LD. No default. */
  bylineField?: string
  /**
   * Long-form body of flat documents. Defaults to the first `markdown` or
   * `richtext` field that isn't the summary.
   */
  bodyField?: string
  /** Publication date for JSON-LD `datePublished`. No default. */
  dateField?: string
  /**
   * Data migrations for this collection's documents, in ascending `version`
   * order. Each document records the version it was written at
   * (`_contentVersion`); older documents are upgraded on read and by
   * `tanstack-cms migrate`, which persists the result.
   */
  migrations?: ReadonlyArray<ContentMigration>
  /**
   * schema.org type of this collection's documents for JSON-LD, e.g.
   * `'BlogPosting'` or `'Article'`. Article types also emit `og:type` `article`.
   * Defaults to `'WebPage'`.
   */
  schemaType?: string
  /** If true, this collection represents a single global document. */
  isSingleton?: boolean
  /**
   * If true, this is a system-managed collection (e.g. the built-in `asset`
   * collection): it is a fully governed document collection, but hidden from
   * the normal collection list and the "New document" menu. It is surfaced
   * through a dedicated admin view (the media library) instead.
   */
  system?: boolean
  /**
   * If true, documents in this collection are read-only (cannot be created,
   * updated, staged, or deleted). Automatically true when backed by a
   * read-only storage adapter (one whose `readOnly` flag is set).
   */
  readOnly?: boolean
  /**
   * Optional per-collection storage adapter. Overrides the global
   * `defineCms({ storage })` for this collection.
   */
  storage?: StorageAdapter
  /** Optional lifecycle hooks triggered on document operations. */
  hooks?: CollectionHooks<TDoc>
  /** Narrow read / write / publish / delete for this collection by role. */
  access?: CollectionAccess
  /**
   * This collection's document state strategy, overriding
   * `defineCms({ documentState })`.
   */
  documentState?: AnyDocumentStateStrategy
  /**
   * Public URL path of a document (e.g. `(doc, id) => \`/post/${id}\``), or
   * null when it has no page. Used by the sitemap, the admin's public link,
   * and the redirect a published document gets when its URL changes.
   * Defaults to `{publicPrefix}/{locator}` when `publicPrefix` is set;
   * collections with neither are left out.
   */
  path?: (doc: TDoc, id: string) => string | null
  /**
   * Where the public site serves this collection: `'/docs'` serves the
   * document at locator `guides/intro` at `/docs/guides/intro` (and the
   * collection root at `/docs`), and `'/'` mounts it at the site root.
   * `createRoutes` mounts a catch-all route for it, and `path` defaults to
   * the locator under it. Unset: the collection has no catch-all route.
   */
  publicPrefix?: string
  /** Admin list-view defaults. */
  admin?: CollectionAdmin
  fields: Array<Field>
}

export interface CollectionAdmin {
  /**
   * Field names shown as extra columns in the admin list (after the title).
   * Editors can toggle columns; this is the default set.
   */
  columns?: Array<string>
  /** Initial list sort. Defaults to most recently updated first. */
  defaultSort?: { field: string; dir?: 'asc' | 'desc' }
}

export interface SystemMetadata {
  published?: boolean
  slug?: string
  publishAt?: string
  unpublishAt?: string
  locale?: string
  translationOf?: string
  translations?: Record<string, string>
  /** ISO datetime the document was soft-deleted (moved to trash); absent when live. */
  deletedAt?: string
  _revision?: number
  _updatedAt?: string
  /** Data-migration version the document was written at (`Collection.migrations`). */
  _contentVersion?: number
  /** User id this document is assigned to (editorial workflow). */
  _assignee?: string
  /** User id that owns this document (editorial workflow). */
  _owner?: string
}

type InferSelectOption<TOpt> = TOpt extends string
  ? TOpt
  : TOpt extends { readonly value: infer V extends string }
    ? V
    : string

type InferFields<TFields> =
  TFields extends ReadonlyArray<Field>
    ? { [F in TFields[number] as F['name']]: InferFieldValue<F> }
    : Record<string, JsonValue>

export type InferFieldValue<TField extends Field> =
  TField['type'] extends keyof CustomFieldTypes
    ? CustomFieldTypes[TField['type']]
    : InferBuiltInFieldValue<TField>

type InferBuiltInFieldValue<TField extends Field> = TField['type'] extends
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'richtext'
  | 'slug'
  | 'email'
  | 'url'
  | 'color'
  | 'image'
  | 'date'
  | 'datetime'
  ? string
  : TField['type'] extends 'group'
    ? InferFields<TField['fields']>
    : TField['type'] extends 'array'
      ? Array<InferFields<TField['fields']>>
      : TField['type'] extends 'select'
        ? TField['options'] extends ReadonlyArray<infer TOpt>
          ? [InferSelectOption<TOpt>] extends [never]
            ? string
            : InferSelectOption<TOpt>
          : string
        : TField['type'] extends 'number'
          ? number
          : TField['type'] extends 'boolean'
            ? boolean
            : TField['type'] extends 'multiselect'
              ? Array<string>
              : TField['type'] extends 'relation' | 'asset'
                ? TField['many'] extends true
                  ? Array<string>
                  : string
                : TField['type'] extends 'blocks'
                  ? Array<Block>
                  : TField['type'] extends 'json'
                    ? JsonValue
                    : JsonValue

export type InferDoc<TCollection extends Collection> = {
  [F in TCollection['fields'][number] as F['name']]: InferFieldValue<F>
} & SystemMetadata

export type InferBlock<TBlock extends BlockType> = {
  _type: TBlock['type']
} & {
  [F in TBlock['fields'][number] as F['name']]: InferFieldValue<F>
}

/**
 * The document type inferred from a collection's `fields` plus the system
 * metadata, used to type a collection's `hooks` and `path` callbacks. Mirrors
 * {@link InferDoc} but takes the `fields` array directly so it can be computed
 * from a {@link defineCollection} argument before the full collection type is
 * assembled.
 */
export type InferDocFromFields<TFields> = InferFields<TFields> & SystemMetadata

/**
 * The shape {@link defineCollection} accepts: a {@link Collection} whose `hooks`
 * and `path` callbacks are typed against the document inferred from `TFields`.
 * This is how a caller's hook/path `doc` parameter becomes the inferred doc
 * type (with the declared fields) instead of the loose `Doc`.
 */
export type DefineCollectionInput<TFields> = Omit<
  Collection<InferDocFromFields<TFields>>,
  'fields'
> & { fields: TFields }

/** Return the block-array field name for a collection, if one exists. */
export function getBlocksField(collection: Collection): string | undefined {
  return (
    collection.blocksField ??
    collection.fields.find((f) => f.type === 'blocks')?.name
  )
}

/** Return the primary image field name for a collection, if one exists. */
export function getImageField(collection: Collection): string | undefined {
  return (
    collection.imageField ??
    collection.fields.find((f) => f.type === 'image')?.name
  )
}

/** Return the slug field name for a collection, if one exists. */
export function getSlugField(collection: Collection): string | undefined {
  return (
    collection.slugField ??
    collection.fields.find((f) => f.name === 'slug')?.name
  )
}

/** Return the declared short-summary field, if any. */
export function getSummaryField(collection: Collection): string | undefined {
  return collection.summaryField
}

/** Return the declared byline (author name) field, if any. */
export function getBylineField(collection: Collection): string | undefined {
  return collection.bylineField
}

/** Default name of the built-in asset collection (`defineCms({ assets })` overrides). */
export const DEFAULT_ASSET_COLLECTION = 'asset'

/** The configured asset-collection name, or the default when unset. */
export function assetCollectionName(): string {
  try {
    return getCmsConfig().assets?.collection || DEFAULT_ASSET_COLLECTION
  } catch {
    return DEFAULT_ASSET_COLLECTION
  }
}

/**
 * The target collection a relation-like field points at: `field.collection`
 * for a `relation`, the asset collection for an `asset`. Returns `undefined`
 * for any other field type.
 */
export function relationTarget(field: Field): string | undefined {
  if (field.type === 'relation') return field.collection
  if (field.type === 'asset') return field.collection ?? assetCollectionName()
  return undefined
}

/** Whether a field stores document id(s) that reference another collection. */
export function isRelationField(field: Field): boolean {
  return field.type === 'relation' || field.type === 'asset'
}

/**
 * Return the long-form body field of a flat (non-block) document: the
 * declared `bodyField`, else the first `markdown` or `richtext` field that
 * isn't the summary.
 */
export function getBodyField(collection: Collection): string | undefined {
  if (collection.bodyField) return collection.bodyField
  return collection.fields.find(
    (f) =>
      (f.type === 'markdown' || f.type === 'richtext') &&
      f.name !== collection.summaryField,
  )?.name
}

/** Return the declared publication-date field, if any. */
export function getDateField(collection: Collection): string | undefined {
  return collection.dateField
}

/** The field each content role of a collection resolves to. */
export interface CollectionRoles {
  title: string
  slug?: string
  blocks?: string
  image?: string
  summary?: string
  byline?: string
  body?: string
  date?: string
}

/**
 * Resolve every content role of a collection: what cards, on-page editing,
 * and `cmsHead` read for its title, image, summary, byline, body, and date.
 * Roles are the declared fields, plus one rule each for slug (a field named
 * `slug`), blocks (the first `blocks` field), image (the first `image`
 * field), and body (see {@link getBodyField}).
 */
export function getCollectionRoles(collection: Collection): CollectionRoles {
  return {
    title: collection.titleField,
    slug: getSlugField(collection),
    blocks: getBlocksField(collection),
    image: getImageField(collection),
    summary: getSummaryField(collection),
    byline: getBylineField(collection),
    body: getBodyField(collection),
    date: getDateField(collection),
  }
}

/** Whether a schema.org type is an article (`Article`, `BlogPosting`, `NewsArticle`, …). */
export function isArticleSchemaType(type: string | undefined): boolean {
  return Boolean(type && /Article|Posting/.test(type))
}

/** Normalize a field's `options` array into `{ value, label }` pairs. */
export function normalizeFieldOptions(
  options?: ReadonlyArray<FieldOption>,
): Array<NormalizedFieldOption> {
  if (!options) return []
  return options.map((opt) =>
    typeof opt === 'string' ? { value: opt, label: opt } : opt,
  )
}

function jsonEquals(a: JsonValue | undefined, b: JsonValue): boolean {
  if (a === b) return true
  if (
    (typeof a === 'object' && a !== null) ||
    (typeof b === 'object' && b !== null)
  ) {
    return JSON.stringify(a) === JSON.stringify(b)
  }
  return false
}

/**
 * Whether a field is visible given its `showWhen` condition and the values of
 * its sibling fields (the enclosing object: the collection root, the `group`
 * object, or the current `array` item). A field with no `showWhen` is always
 * visible. When both `equals` and `oneOf` are set, either matching shows it.
 */
export function isFieldVisible(
  field: Field,
  siblings: Record<string, JsonValue | undefined> | undefined,
): boolean {
  const cond = field.showWhen
  if (!cond) return true
  const actual = siblings?.[cond.field]
  let matched = false
  if ('equals' in cond && cond.equals !== undefined) {
    matched = jsonEquals(actual, cond.equals)
  }
  if (!matched && cond.oneOf) {
    matched = cond.oneOf.some((v) => jsonEquals(actual, v))
  }
  return matched
}

/** The app's block palette (from `defineCms`). */
export function blockTypes(): Array<BlockType> {
  return getCmsConfig().blockTypes
}

/** The block palette as a `_type` → BlockType lookup. */
export function blockTypeMap(): Record<string, BlockType> {
  return Object.fromEntries(blockTypes().map((b) => [b.type, b]))
}

/** The app's collections (from `defineCms`). */
export function collections(): Record<string, Collection> {
  return getCmsConfig().collections
}

/**
 * Whether a collection is read-only (via `collection.readOnly`, a read-only
 * per-collection `collection.storage`, or a read-only global `defineCms({ storage })`).
 */
export function isCollectionReadOnly(
  collection:
    | {
        name?: string
        readOnly?: boolean
        storage?: { readOnly?: boolean }
      }
    | string
    | undefined,
): boolean {
  let col = typeof collection === 'string' ? undefined : collection
  let globalReadOnly = false
  try {
    const cfg = getCmsConfig()
    if (typeof collection === 'string') {
      col = cfg.collections[collection]
    }
    // A `StorageFactory` is resolved lazily; don't construct it here just to
    // read a flag. Factories are the writable embedded/server engines, so treat
    // them as not read-only (a ready read-only adapter still reports via object).
    globalReadOnly =
      typeof cfg.storage === 'function' ? false : Boolean(cfg.storage?.readOnly)
  } catch {
    // config not registered
  }
  if (!col) return globalReadOnly
  if (col.readOnly === true) return true
  if (col.storage) return Boolean(col.storage.readOnly)
  return globalReadOnly
}

function describeField(base: string, field: Field): string {
  return field.description ? `${base} — ${field.description}` : base
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * A locator in its canonical form: leading, trailing and doubled `/`
 * dropped, so `/guides//intro/` is `guides/intro` and `/` is `''`, the
 * collection root.
 */
export function normalizeLocator(input: string): string {
  return input
    .split('/')
    .filter((segment) => segment !== '')
    .join('/')
}

/** A valid `nested: true` slug: kebab-case segments, or `/` for the root. */
function isNestedSlug(value: string): boolean {
  const normalized = normalizeLocator(value)
  if (normalized === '') return value.includes('/')
  return normalized.split('/').every((segment) => SLUG_RE.test(segment))
}

const NESTED_SLUG_FORMAT = {
  check: isNestedSlug,
  message:
    'Use lowercase-kebab-case segments separated by "/" (or "/" alone for the collection root)',
  hint: 'lowercase-kebab-case/path',
}
const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isUrl(v: string): boolean {
  if (v.startsWith('/')) return !v.startsWith('//')
  try {
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(v).protocol)
  } catch {
    return false
  }
}

const FORMATS: Partial<
  Record<
    BuiltInFieldType,
    { check: (v: string) => boolean; message: string; hint: string }
  >
> = {
  slug: {
    check: (v) => SLUG_RE.test(v),
    message: 'Use lowercase letters, numbers, and single hyphens',
    hint: 'lowercase-kebab-case',
  },
  email: {
    check: (v) => EMAIL_RE.test(v),
    message: 'Enter a valid email address',
    hint: 'email address',
  },
  url: {
    check: isUrl,
    message: 'Enter an http(s) URL or a path starting with /',
    hint: 'URL or /path',
  },
  color: {
    check: (v) => COLOR_RE.test(v),
    message: 'Enter a hex color like #1d4ed8',
    hint: 'hex color',
  },
}

/**
 * Lowercase kebab-case for URLs: `"Héllo, World!"` → `"hello-world"`. With
 * `nested`, each `/`-separated segment is slugified on its own:
 * `"Guides/Getting Started"` → `"guides/getting-started"`.
 */
export function slugify(input: string, options?: { nested?: boolean }): string {
  if (options?.nested) {
    return input
      .split('/')
      .map((segment) => slugify(segment))
      .filter(Boolean)
      .join('/')
  }
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96)
    .replace(/-+$/, '')
}

/**
 * A string schema enforcing `required` (non-empty), `min`/`max` length, and an
 * optional format. Empty optional values are always accepted.
 */
function stringRules(
  field: Field,
  format?: { check: (v: string) => boolean; message: string },
) {
  return z.string().superRefine((v, ctx) => {
    if (v === '') {
      if (field.required === true) {
        ctx.addIssue({ code: 'custom', message: `${field.label} is required` })
      }
      return
    }
    const len = [...v].length
    if (field.min !== undefined && len < field.min) {
      ctx.addIssue({
        code: 'custom',
        message: `Must be at least ${field.min} characters`,
      })
    }
    if (field.max !== undefined && len > field.max) {
      ctx.addIssue({
        code: 'custom',
        message: `Must be at most ${field.max} characters`,
      })
    }
    if (format && !format.check(v)) {
      ctx.addIssue({ code: 'custom', message: format.message })
    }
  })
}

function countRules<T extends z.ZodArray<z.ZodTypeAny>>(
  field: Field,
  schema: T,
): T {
  let out = schema
  if (field.min !== undefined) out = out.min(field.min) as T
  if (field.max !== undefined) out = out.max(field.max) as T
  return out
}

function fieldsShape(fields: ReadonlyArray<Field>) {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const f of fields) shape[f.name] = fieldZod(f)
  return shape
}

/**
 * Wrap a field's value schema so a `localized: true` field validates as a
 * tagged per-locale map (`{ _i18n: true, values: { <code>: <value> } }`).
 *
 * The default (primary) locale's entry is validated by the field's real schema
 * — so `required` and format rules bind there — while other locales are
 * validated loosely (any JSON) because a missing or empty translation is
 * allowed and resolves through the fallback chain on read. The whole map is
 * optional: a field with no translations yet stores a plain default value, and
 * the input is accepted either way (plain value or map).
 */
function localizedFieldZod(field: Field, base: z.ZodTypeAny): z.ZodTypeAny {
  const i18n = contentLocales()
  // Without configured locales there is nothing to key a map on; behave as a
  // normal field so `localized` is a no-op rather than an error.
  if (!i18n) return base
  const defaultLocale = i18n.defaultLocale
  const map = z
    .object({
      _i18n: z.literal(true),
      values: z.record(z.string(), z.unknown()).superRefine((values, ctx) => {
        const parsed = base.safeParse(
          (values as Record<string, unknown>)[defaultLocale],
        )
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            ctx.addIssue({
              code: 'custom',
              message: issue.message,
              path: [defaultLocale, ...issue.path],
            })
          }
        }
      }),
    })
    .describe(describeField(`${field.label} (localized)`, field))
  // Accept either the tagged map or a plain value (pre-localization content,
  // or a non-localized write); plain values are validated by the base schema.
  // Optional at the object level so an omitted localized field is allowed (the
  // inner `base` already carries the field's own required/default rules).
  return z.union([map, base]).optional()
}

function fieldZod(rawField: Field): z.ZodTypeAny {
  if (rawField.localized) {
    return localizedFieldZod(
      rawField,
      fieldZod({ ...rawField, localized: false }),
    )
  }
  // A conditionally-visible field is never hard-required in the base Zod
  // schema: its `required` / bounds are enforced only when visible, in
  // `checkFieldRules` (which has access to sibling values). This keeps a save
  // from being blocked by a hidden field.
  const field: Field = rawField.showWhen
    ? { ...rawField, required: false }
    : rawField
  const isOptionalScalar =
    field.required === false || field.defaultValue !== undefined

  switch (field.type) {
    case 'number': {
      let num = z.number()
      if (field.min !== undefined) num = num.min(field.min)
      if (field.max !== undefined) num = num.max(field.max)
      const schema = isOptionalScalar
        ? num.optional().default(Number(fieldDefault(field)))
        : num
      return schema.describe(describeField(field.label, field))
    }
    case 'slug':
    case 'email':
    case 'url':
    case 'color': {
      const format =
        field.type === 'slug' && field.nested
          ? NESTED_SLUG_FORMAT
          : FORMATS[field.type as BuiltInFieldType]
      const base = stringRules(field, format)
      const schema =
        field.required === true
          ? base
          : base.optional().default(String(fieldDefault(field)))
      return schema.describe(
        describeField(`${field.label} (${format?.hint ?? field.type})`, field),
      )
    }
    case 'group': {
      const obj = z.object(fieldsShape(field.fields ?? []))
      const schema =
        field.required === true && field.defaultValue === undefined
          ? obj
          : obj.optional().prefault(fieldDefault(field) as never)
      return schema.describe(describeField(field.label, field))
    }
    case 'array': {
      const arr = countRules(
        field,
        z.array(z.object(fieldsShape(field.fields ?? []))),
      )
      return arr
        .optional()
        .prefault(fieldDefault(field) as never)
        .describe(describeField(`${field.label} (list)`, field))
    }
    case 'boolean': {
      const schema = isOptionalScalar
        ? z
            .boolean()
            .optional()
            .default(Boolean(fieldDefault(field)))
        : z.boolean()
      return schema.describe(describeField(field.label, field))
    }
    case 'text':
    case 'textarea':
    case 'markdown':
    case 'richtext': {
      const base = stringRules(field)
      const schema = isOptionalScalar
        ? base.optional().default(String(fieldDefault(field)))
        : base
      return schema.describe(
        describeField(
          field.type === 'richtext' || field.type === 'markdown'
            ? `${field.label} (Markdown)`
            : field.label,
          field,
        ),
      )
    }
    case 'image': {
      // `image` is the URL-valued specialization of an image asset: it stores
      // the portable `/api/media/<id>` string (which resolves to a kind-narrowed
      // `asset` document), rather than an asset id like the `asset` field. Kept
      // as its own type because markdown bodies and block `src` fields embed the
      // same URL string; use `asset`/`assetField` for a governed id reference.
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(describeField(`${field.label} (image URL)`, field))
    }
    case 'date': {
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(
        describeField(`${field.label} (ISO date YYYY-MM-DD)`, field),
      )
    }
    case 'datetime': {
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(
        describeField(`${field.label} (ISO datetime)`, field),
      )
    }
    case 'select': {
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      const def = String(fieldDefault(field))
      if (opts.length > 0) {
        if (field.required === true) {
          return z
            .enum(opts as [string, ...Array<string>])
            .describe(
              describeField(`${field.label} (${opts.join(' | ')})`, field),
            )
        }
        const allowed = opts.includes('') ? opts : ['', ...opts]
        return z
          .enum(allowed as [string, ...Array<string>])
          .optional()
          .default(def)
          .describe(
            describeField(`${field.label} (${opts.join(' | ')})`, field),
          )
      }
      return (
        field.required === true
          ? z.string().min(1)
          : z.string().optional().default(def)
      ).describe(describeField(field.label, field))
    }
    case 'multiselect': {
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      const itemSchema =
        opts.length > 0
          ? z.enum(opts as [string, ...Array<string>])
          : z.string()
      const def = fieldDefault(field)
      return countRules(field, z.array(itemSchema))
        .optional()
        .default(Array.isArray(def) ? (def as Array<string>) : [])
        .describe(
          describeField(
            opts.length > 0
              ? `${field.label} (values from: ${opts.join(', ')})`
              : field.label,
            field,
          ),
        )
    }
    case 'asset':
    case 'relation': {
      const target = relationTarget(field) ?? 'document'
      const noun = field.type === 'asset' ? 'asset' : `related ${target}`
      if (field.many) {
        const def = fieldDefault(field)
        return countRules(field, z.array(z.string()))
          .optional()
          .default(Array.isArray(def) ? (def as Array<string>) : [])
          .describe(
            describeField(`${field.label} (IDs of ${noun} documents)`, field),
          )
      }
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(
        describeField(`${field.label} (ID of a ${noun} document)`, field),
      )
    }
    case 'json': {
      const base = z.union([
        z.record(z.string(), z.unknown()),
        z.array(z.unknown()),
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
      ])
      const schema =
        field.required === true
          ? base
          : base.optional().default(fieldDefault(field))
      return schema.describe(describeField(field.label, field))
    }
    case 'blocks':
      return blocksSchema().describe(describeField(field.label, field))
    default: {
      const def = customFieldType(field)
      const base = def.schema(field)
      const schema =
        field.required === true
          ? base
          : base.optional().default(fieldDefault(field) as never)
      return schema.describe(
        describeField(
          def.hint ? `${field.label} (${def.hint})` : field.label,
          field,
        ),
      )
    }
  }
}

function blockZod(bt: BlockType) {
  return z.object({ _type: z.literal(bt.type), ...fieldsShape(bt.fields) })
}

/** `z.array(discriminatedUnion)` over every block type, keyed on `_type`. */
export function blocksSchema() {
  const variants = blockTypes().map(blockZod)
  if (variants.length === 0) {
    return z.array(z.object({ _type: z.string() }).passthrough())
  }
  return z.array(
    z.discriminatedUnion(
      '_type',
      // oxlint-disable-next-line eslint-js/no-restricted-syntax -- Zod v4 discriminatedUnion tuple signature requires cast from dynamic array
      variants as unknown as [
        z.ZodObject<any>,
        z.ZodObject<any>,
        ...Array<z.ZodObject<any>>,
      ],
    ),
  )
}

/**
 * A union-free schema for AI structured output: one flat object with a `_type`
 * enum and every block field made optional. Anthropic's structured output
 * rejects `oneOf` (what a discriminated union emits), so the model fills this
 * flat shape and `normalizeBlocks` reshapes it back into proper typed blocks.
 */
export function aiBlocksSchema() {
  const palette = blockTypes()
  if (palette.length === 0) {
    return z.array(z.object({ _type: z.string() }))
  }
  const types = palette.map((b) => b.type) as [string, ...Array<string>]
  const fieldsByName = new Map<string, Array<Field>>()
  for (const bt of palette) {
    for (const f of bt.fields) {
      const list = fieldsByName.get(f.name) ?? []
      list.push(f)
      fieldsByName.set(f.name, list)
    }
  }
  const shape: Record<string, z.ZodTypeAny> = { _type: z.enum(types) }
  for (const [name, fields] of fieldsByName) {
    const byType = new Map<string, Array<Field>>()
    for (const f of fields) {
      const key =
        f.type === 'relation' || f.type === 'asset'
          ? f.many
            ? `${f.type}:many`
            : `${f.type}:one`
          : f.type
      const group = byType.get(key) ?? []
      group.push(f)
      byType.set(key, group)
    }

    const typeSchemas: Array<z.ZodTypeAny> = []
    for (const [, groupFields] of byType) {
      const first = groupFields[0]
      if (!first) continue
      if (first.type === 'select' || first.type === 'multiselect') {
        const seen = new Set<string>()
        const mergedOptions: Array<NormalizedFieldOption> = []
        for (const gf of groupFields) {
          for (const opt of normalizeFieldOptions(gf.options)) {
            if (!seen.has(opt.value)) {
              seen.add(opt.value)
              mergedOptions.push(opt)
            }
          }
        }
        typeSchemas.push(
          fieldZod({
            ...first,
            name,
            label: name,
            options: mergedOptions,
          }).optional(),
        )
      } else {
        typeSchemas.push(fieldZod({ ...first, name, label: name }).optional())
      }
    }

    const singleSchema = typeSchemas[0]
    if (typeSchemas.length === 1 && singleSchema) {
      shape[name] = singleSchema
    } else if (typeSchemas.length > 1) {
      shape[name] = z
        .union(
          typeSchemas as [z.ZodTypeAny, z.ZodTypeAny, ...Array<z.ZodTypeAny>],
        )
        .optional()
    }
  }
  return z.array(z.object(shape))
}

function coerceBlockFieldValue(field: Field, rawVal: unknown): JsonValue {
  if (rawVal === undefined || rawVal === null) {
    return fieldDefault(field)
  }
  switch (field.type) {
    case 'select': {
      if (typeof rawVal !== 'string') return fieldDefault(field)
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      if (opts.length > 0 && rawVal !== '' && !opts.includes(rawVal)) {
        return fieldDefault(field)
      }
      return rawVal
    }
    case 'multiselect': {
      if (!Array.isArray(rawVal)) return fieldDefault(field)
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      const strs = rawVal.map((v) => String(v))
      return opts.length > 0 ? strs.filter((v) => opts.includes(v)) : strs
    }
    case 'number': {
      if (typeof rawVal === 'number' && !Number.isNaN(rawVal)) return rawVal
      if (
        typeof rawVal === 'string' &&
        rawVal.trim() !== '' &&
        !Number.isNaN(Number(rawVal))
      ) {
        return Number(rawVal)
      }
      return fieldDefault(field)
    }
    case 'boolean': {
      if (typeof rawVal === 'boolean') return rawVal
      return fieldDefault(field)
    }
    case 'text':
    case 'textarea':
    case 'markdown':
    case 'richtext':
    case 'slug':
    case 'email':
    case 'url':
    case 'color':
    case 'image':
    case 'date':
    case 'datetime': {
      if (typeof rawVal === 'string') return rawVal
      if (typeof rawVal === 'number' || typeof rawVal === 'boolean') {
        return String(rawVal)
      }
      return fieldDefault(field)
    }
    case 'relation':
    case 'asset':
    case 'blocks':
    case 'json':
    case 'group':
    case 'array':
      return rawVal as JsonValue
    default: {
      const parsed = customFieldType(field).schema(field).safeParse(rawVal)
      return parsed.success ? (parsed.data as JsonValue) : fieldDefault(field)
    }
  }
}

/** Reshape flat AI output into typed blocks, keeping only each type's fields. */
export function normalizeBlocks(
  raw: Array<Record<string, unknown>>,
): Array<Block> {
  const map = blockTypeMap()
  const out: Array<Block> = []
  for (const r of raw) {
    const bt = map[String(r._type)]
    if (!bt) continue
    const block: Block = { _type: bt.type }
    for (const f of bt.fields) {
      block[f.name] = coerceBlockFieldValue(f, r[f.name])
    }
    out.push(block)
  }
  return out
}

/** System metadata fields supported on every document (publishing, slugs, scheduling, i18n, revisions). */
const systemMetadataShape: Record<string, z.ZodTypeAny> = {
  published: z.boolean().optional(),
  slug: z.string().optional(),
  publishAt: z
    .string()
    .optional()
    .describe('Optional ISO datetime when this document should auto-publish.'),
  unpublishAt: z
    .string()
    .optional()
    .describe(
      'Optional ISO datetime when this document should auto-unpublish.',
    ),
  locale: z
    .string()
    .optional()
    .describe('BCP-47 locale tag for this document (e.g. "en", "es", "fr").'),
  translationOf: z
    .string()
    .optional()
    .describe('Canonical document ID that this localized document translates.'),
  translations: z
    .record(z.string(), z.string())
    .optional()
    .describe('Map of locale code to translated document ID.'),
  deletedAt: z
    .string()
    .optional()
    .describe(
      'ISO datetime when this document was soft-deleted (moved to trash). Absent for live documents.',
    ),
  _revision: z.number().optional(),
  _updatedAt: z.string().optional(),
  _assignee: z
    .string()
    .optional()
    .describe('User id this document is assigned to (editorial workflow).'),
  _owner: z
    .string()
    .optional()
    .describe('User id that owns this document (editorial workflow).'),
}

/** System metadata, with `locale` limited to `defineCms({ i18n })` codes when set. */
function systemMetadata(): Record<string, z.ZodTypeAny> {
  const i18n = contentLocales()
  if (!i18n) return systemMetadataShape
  const codes = i18n.locales.map((l) => l.code) as [string, ...Array<string>]
  return {
    ...systemMetadataShape,
    locale: z
      .enum(codes)
      .optional()
      .describe(
        `Locale of this document: one of ${codes.map((c) => `"${c}"`).join(', ')}.`,
      ),
  }
}

/** The Zod schema for a collection, derived from its field list + system metadata. */
export function schemaFor(collection: Collection) {
  return z.object({
    ...systemMetadata(),
    ...fieldsShape(collection.fields),
  })
}

/** Schema over only the scalar fields (no blocks) — for AI structured output. */
export function scalarSchemaFor(collection: Collection) {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const field of collection.fields) {
    if (field.type === 'blocks') continue
    shape[field.name] = fieldZod(field)
  }
  return z.object(shape)
}

function fieldDefault(field: Field): JsonValue {
  if (field.defaultValue !== undefined) {
    return field.defaultValue
  }
  switch (field.type) {
    case 'boolean':
      return false
    case 'number':
      return 0
    case 'blocks':
    case 'multiselect':
      return []
    case 'relation':
    case 'asset':
      return field.many ? [] : ''
    case 'select': {
      const opts = normalizeFieldOptions(field.options)
      return opts[0]?.value ?? ''
    }
    case 'json':
      return {}
    case 'group':
      return emptyFields(field.fields ?? [])
    case 'array':
      return []
    case 'date':
    case 'datetime':
    case 'image':
    case 'text':
    case 'textarea':
    case 'markdown':
    case 'richtext':
    case 'slug':
    case 'email':
    case 'url':
    case 'color':
      return ''
    default: {
      const def = customFieldType(field).defaultValue
      if (typeof def === 'function') return def(field)
      return def ?? null
    }
  }
}

function emptyFields(fields: ReadonlyArray<Field>): Doc {
  const doc: Doc = {}
  for (const field of fields) doc[field.name] = fieldDefault(field)
  return doc
}

/** A new item for an `array` field, with its sub-fields defaulted. */
export function emptyArrayItem(field: Field): Doc {
  return emptyFields(field.fields ?? [])
}

/**
 * Fill values derived from other fields: empty `slug` fields are generated
 * from their `from` field (default: the collection's `titleField`), and with
 * `defineCms({ i18n })` a missing `locale` becomes the default locale.
 */
export function fillDerivedFields<T extends Record<string, unknown>>(
  collection: Collection,
  doc: T,
): T & Record<string, unknown> {
  let out: T & Record<string, unknown> = doc
  const i18n = contentLocales()
  if (i18n && (typeof doc.locale !== 'string' || doc.locale === '')) {
    out = { ...out, locale: i18n.defaultLocale }
  }
  for (const field of collection.fields) {
    if (field.type !== 'slug') continue
    const current = doc[field.name]
    if (typeof current === 'string' && current !== '') continue
    if (isLocalizedValue(current)) continue
    const source = doc[field.from ?? collection.titleField]
    if (typeof source !== 'string' || !source.trim()) continue
    out = {
      ...out,
      [field.name]: slugify(source, { nested: field.nested }),
    }
  }
  return out
}

export function emptyDoc(collection: Collection): Doc {
  return emptyFields(collection.fields)
}

/** A new block of the given type, with its fields defaulted. */
export function emptyBlock(type: string): Block {
  const bt = blockTypeMap()[type]
  const block: Block = { _type: type }
  if (bt) for (const field of bt.fields) block[field.name] = fieldDefault(field)
  return block
}
