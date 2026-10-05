/**
 * `@tanstack-cms/core` — client-safe public API.
 *
 * The CMS engine's content-model config, schema/field system, operation
 * registry, and shared UI. Import the server runtime (store, server fns, MCP)
 * from `@tanstack-cms/core/server`, and mount the admin/public routes from
 * `@tanstack-cms/core/routes`.
 */

// Config seam — how an app injects its content model.
export { defineCms, getCmsConfig } from './config'
export type { CmsConfig, SeedStore } from './config'

// Schema-as-code: the field/block type system + derived zod schemas & helpers.
export {
  blockTypes,
  blockTypeMap,
  collections,
  blocksSchema,
  aiBlocksSchema,
  normalizeBlocks,
  schemaFor,
  scalarSchemaFor,
  emptyDoc,
  emptyBlock,
} from './schema'
export type {
  FieldType,
  Field,
  BlockType,
  Collection,
  Block,
  Doc,
  JsonValue,
} from './schema'

// The CMS operation registry (client-safe: names, descriptions, input schemas).
export { opSchemas } from './ops'
export type { OpSchema } from './ops'

// Shared UI.
export { BlockView } from './components/blocks-view'
export { MediaImg } from './lib/media-img'
export { WebMcpBadge } from './lib/webmcp'
