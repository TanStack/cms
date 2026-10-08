/**
 * `@tanstack/cms-core` — framework-agnostic CMS engine.
 *
 * Content-model config, schema/field system, the SQLite store, the operation
 * registry, the auth contract, and agent operations. No React, no TanStack
 * Start: import the API layer from `@tanstack/cms-api`, the React UI from
 * `@tanstack/cms-ui-react`, and the typed HTTP client from
 * `@tanstack/cms-client`.
 */

// Config seam — how an app injects its content model.
export { defineCms, getCmsConfig } from './config'
export type {
  CmsConfig,
  SeedStore,
  CmsTheme,
  CmsVariant,
  CmsAiConfig,
  CmsMcpConfig,
  Register,
} from './config'

// Theme resolution (semantic design tokens + CSS-var generation).
export { getTheme, themeCss, DEFAULT_TOKENS } from './lib/theme'
export type { ResolvedTheme } from './lib/theme'

// SEO & OpenGraph head helper.
export { cmsHead } from './lib/seo'
export type { CmsHeadOptions, CmsHeadResult } from './lib/seo'

// Schema-as-code: the field/block type system + derived zod schemas & helpers.
export {
  defineCollection,
  defineBlock,
  blockTypes,
  blockTypeMap,
  collections,
  blocksSchema,
  aiBlocksSchema,
  normalizeBlocks,
  normalizeFieldOptions,
  schemaFor,
  scalarSchemaFor,
  emptyDoc,
  emptyBlock,
  getBlocksField,
  getImageField,
  getSlugField,
} from './schema'
export type {
  FieldType,
  FieldOption,
  NormalizedFieldOption,
  Field,
  BlockType,
  Collection,
  CollectionHooks,
  SystemMetadata,
  InferFieldValue,
  InferDoc,
  InferBlock,
  Block,
  Doc,
  JsonValue,
} from './schema'

// The CMS operation registry (client-safe: names, descriptions, input schemas).
export { opSchemas } from './ops'
export type { OpSchema } from './ops'

// Framework-agnostic authorization contract. React bindings (context, hooks,
// mock auth switcher) live in `@tanstack/cms-ui-react`.
export {
  normalizeSession,
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
} from './lib/auth'
export type {
  CmsUser,
  CmsSession,
  CmsAiCapabilities,
  CmsAuthConfig,
  ComponentType,
} from './lib/auth'
