/**
 * `@tanstack/cms-core` — client-safe public API.
 *
 * The CMS engine's content-model config, schema/field system, operation
 * registry, and shared UI. Import the server runtime (store, server fns, MCP)
 * from `@tanstack/cms-core/server`, and mount the admin/public routes from
 * `@tanstack/cms-core/routes`.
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

// Schema-as-code: the field/block type system + derived zod schemas & helpers.
export {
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

// Shared UI.
export { BlockView } from './components/blocks-view'
export { MarkdownEditor } from './components/markdown-editor'
export type {
  MarkdownEditorProps,
  MarkdownEditorMode,
} from './components/markdown-editor'
export {
  InteractivePageContent,
  InteractivePostContent,
} from './components/on-page-editor'
export type {
  SelectedPageObject,
  SelectedPostObject,
} from './components/on-page-editor'
export { MediaImg } from './lib/media-img'
export { WebMcpBadge } from './lib/webmcp'

// Pluggable authorization.
export {
  CmsAuthProvider,
  useCmsAuth,
  AuthHeaderSlot,
  createMockAuth,
  normalizeSession,
  DEFAULT_MOCK_PERSONAS,
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
} from './lib/auth'
export type {
  CmsUser,
  CmsSession,
  CmsAuthConfig,
  MockRoleKey,
  MockPersona,
  CreateMockAuthOptions,
} from './lib/auth'
