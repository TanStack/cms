/**
 * `@tanstack/cms-core` — framework-agnostic CMS engine.
 *
 * Content-model config, schema/field system, roles and errors, the operation
 * registry, the auth contract, and agent operations. No React, no TanStack
 * Start: import the API layer from `@tanstack/cms-api`, the React UI from
 * `@tanstack/cms-ui-react`, and the typed HTTP client from
 * `@tanstack/cms-client`.
 */

// Config seam — how an app injects its content model.
export {
  adminBasePath,
  adminPath,
  applyPlugins,
  cmsLogger,
  contentLocales,
  createCms,
  defineCms,
  defineCmsConfig,
  definePlugin,
  getCmsConfig,
  pluginAdminNav,
  runWithCmsConfig,
} from './config'
export { definePluginDefinition } from './lib/authoring'
export type {
  Cms,
  CmsConfig,
  CmsAdminConfig,
  CmsI18nConfig,
  CmsLocale,
  CmsLogger,
  SeedStore,
  CmsTheme,
  CmsVariant,
  CmsAiConfig,
  CmsAgentConfig,
  CmsMcpConfig,
  CmsMcpKeyConfig,
  CmsReviewConfig,
  CmsReviewAutoApproveContext,
  CmsNotification,
  CmsNotificationsConfig,
  CmsUploadsConfig,
  CmsSecurityConfig,
  CmsSeoConfig,
  CmsWebhook,
  CmsWebhookEvent,
  CmsContentEvent,
  CmsEvent,
  CmsPlugin,
  CmsPluginDefinition,
  CmsPluginRuntime,
  CmsAdminNavItem,
  WithPlugins,
  ResolvedCmsConfig,
  CmsRuntimeConfig,
  CmsRuntimeCollections,
  CmsCollectionRuntime,
  DefinedCmsConfig,
  CollectionsByName,
  CmsRateLimit,
  RateLimitStore,
  Register,
  RegisteredCollections,
  RegisteredCollectionName,
  RegisteredDoc,
  RegisteredOps,
  RegisteredOpName,
  RegisteredOpInput,
  RegisteredOpOutput,
  RegisteredAdminBasePath,
} from './config'

// Theme resolution (semantic design tokens + CSS-var generation).
export {
  interfaceComponentTypes,
  interfaceDefinitionSchema,
  interfaceNodeSchema,
  interfaceStateSchema,
  interfaceInputSchema,
  interfaceScheduleSchema,
  interfaceScheduleHandlers,
  defineInterfaceCollection,
} from './interfaces'
export type {
  InterfaceDefinition,
  InterfaceNode,
  InterfaceState,
  InterfaceResult,
} from './interfaces'

export { getTheme, themeCss, DEFAULT_TOKENS } from './lib/theme'
export type { ResolvedTheme } from './lib/theme'

// SEO & OpenGraph head helper.
export {
  cmsHead,
  cmsJsonLd,
  seoField,
  seoOverrides,
  redirectsCollection,
  isSafeRedirectTarget,
} from './lib/seo'
export type {
  CmsHeadOptions,
  CmsHeadResult,
  CmsJsonLdOptions,
  SeoOverrides,
} from './lib/seo'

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
  isFieldVisible,
  schemaFor,
  scalarSchemaFor,
  emptyDoc,
  emptyBlock,
  emptyArrayItem,
  fillDerivedFields,
  slugify,
  normalizeLocator,
  getBlocksField,
  getImageField,
  getSlugField,
  getSummaryField,
  getBylineField,
  getBodyField,
  getDateField,
  getCollectionRoles,
  isArticleSchemaType,
  isCollectionReadOnly,
  defineFieldType,
  fieldTypeDefinitions,
  getFieldTypeDefinition,
  isBuiltInFieldType,
} from './schema'
export type {
  FieldType,
  BuiltInFieldType,
  CustomFieldTypes,
  FieldTypeDefinition,
  FieldInputProps,
  FieldCellProps,
  FieldOption,
  NormalizedFieldOption,
  Field,
  FieldCondition,
  FieldFacet,
  BlockType,
  Collection,
  CollectionAdmin,
  CollectionRoles,
  CollectionHooks,
  ChangeHookArgs,
  DeleteHookArgs,
  ReadHookArgs,
  ContentMigration,
  SystemMetadata,
  InferFieldValue,
  InferDoc,
  InferDocFromFields,
  DefineCollectionInput,
  InferBlock,
  Block,
  Doc,
  JsonValue,
  FieldValidator,
  FieldValidatorFn,
  StandardSchemaV1,
  StandardSchemaV1Like,
  StandardSchemaV1Issue,
  StandardSchemaV1Result,
  InferStandardInput,
  InferStandardOutput,
} from './schema'
export type { AssetMediaKind } from './schema'

// Locators: the per-locale lookup key behind `get({ collection, locator })`.
export {
  documentPath,
  locatorStrategyOf,
  publicPrefixOf,
  slugOrId,
} from './locator'
export { normalizePublicPrefix } from './lib/public-prefix'
export type { LocatorStrategy, LocatorInput } from './locator'

// Assets as a first-class collection: the built-in `asset` collection and the
// `asset` field type (a kind-narrowable relation to the asset collection).
export {
  DEFAULT_ASSET_COLLECTION,
  ASSET_MEDIA_KINDS,
  assetCollectionName,
  buildAssetCollection,
  assetField,
  isAssetField,
  isRelationField,
  relationTarget,
} from './assets'
export type { AssetDoc, AssetFieldOptions, CmsAssetsConfig } from './assets'

// Field-level localization: per-locale value maps + fallback-chain resolution.
export {
  LOCALIZED_MARKER,
  isLocalizedField,
  isLocalizedValue,
  makeLocalizedValue,
  localeFallbackChain,
  resolveLocalizedValue,
  primaryLocaleValue,
  resolveDocumentLocale,
} from './i18n'
export type { LocalizedValue } from './i18n'

// The CMS operation registry (client-safe: names, descriptions, input schemas).
export {
  actInput,
  agentOpSchemas,
  agentToolName,
  configuredOps,
  defineOp,
  getInput,
  listInput,
  opSchemas,
  readVerbs,
  saveInput,
  sortInput,
  validateWithStandardSchema,
  whereInput,
  writeVerbs,
} from './ops'
export type {
  ActOptions,
  ActResult,
  CmsOpContext,
  CmsOpDefinition,
  CmsToolResult,
  GetOptions,
  ListOptions,
  ListResult,
  OpAccess,
  OpInputSchema,
  OpInputOf,
  OpOutputOf,
  OpSchema,
  PopulateSelection,
  ReadResult,
  ReadVerbName,
  Relations,
  SaveOptions,
  WriteResult,
  WriteState,
  WriteVerbName,
} from './ops'
export { related } from './related'
export type { RelatedAt, RelationPath } from './related'

// Async events: the post-commit, durable half of the eventing design. The
// catalog, the typed envelope, and `defineEventHandler` are client-safe (the
// handler runtime lives in `@tanstack/cms-core/server`).
export { defineEventHandler } from './events'
export type {
  CmsDocumentEventType,
  CmsEventType,
  CmsEventTypeInput,
  CmsEventEnvelope,
  CmsEventsConfig,
  EventHandlerContext,
  EventHandlerDefinition,
  ScopedCmsClient,
} from './events'

// Document state strategies: the workflow a change set follows on its way
// live (`defineCms({ documentState })`, overridable per collection). The types,
// effect constructors and built-in strategies are client-safe; the executor
// lives server-side.
export {
  actorOf,
  commit,
  defineDocumentStateStrategy,
  directStrategy,
  discard,
  emit,
  publish,
  reviewStrategy,
  schedule,
  stage,
  stateGraphToMermaid,
  strategyKey,
  unpublish,
} from './document-state'
export type {
  Action,
  ActionDescriptor,
  ActorType,
  AnyDocumentStateStrategy,
  BuiltInActionType,
  ChangeSetView,
  Decision,
  DocView,
  DocumentStateStrategy,
  Effect,
  EffectType,
  LiveView,
  Migration,
  ReviewState,
  ReviewStrategyOptions,
  StateGraph,
  StrategyActor,
} from './document-state'
// Publishing strategies: when a publish reaches the public, chosen once for
// the whole app (`defineCms({ publishing })`). Client-safe descriptors; the
// interception that reads `kind` lives server-side.
export { livePublishing, releasedPublishing } from './publishing'
export type { PublishingKind, PublishingStrategy } from './publishing'
export type {
  AccessActor,
  AccessContext,
  ReadMode,
} from './server/access-context'

// Framework-agnostic authorization contract. React bindings (context, hooks,
// full mock auth switcher with HeaderControl) live in `@tanstack/cms-ui-react`;
// Svelte bindings live in `@tanstack/cms-ui-dom`.
export {
  normalizeSession,
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
} from './lib/auth'
export type {
  CmsUser,
  CmsSession,
  CmsSessionInput,
  CmsSessionScope,
  CmsAiCapabilities,
  CmsAuthConfig,
  ComponentType,
} from './lib/auth'

// Headless mock / demo auth switcher (framework-agnostic).
// React `HeaderControl` and Svelte `selectPersona`/`MockAuthController` wrappers
// live in their respective UI packages.
export {
  DEFAULT_MOCK_PERSONAS,
  parseCookie,
  matchPersona,
  resolveMockPersona,
  createMockAuthConfig,
} from './lib/mock-auth'
export type {
  MockRoleKey,
  MockPersona,
  CreateMockAuthOptions,
} from './lib/mock-auth'

// In-page WebMCP server (framework-agnostic, optional MCP peer deps).
export { startWebMcpServer } from './lib/webmcp'
export type { WebMcpServerHandle } from './lib/webmcp'

// Roles & permissions (client-safe so UIs can hide what a user can't do).
export {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  permissionsForRole,
  hasPermission,
  canAccessCollection,
  canReadField,
  canWriteField,
  checkRule,
} from './lib/access'
export type {
  Permission,
  BuiltInRole,
  CollectionAction,
  CollectionAccess,
  FieldAccess,
  AccessRule,
  AccessRuleContext,
} from './lib/access'

// Relation values at any depth (client-safe).
export { collectRelations } from './lib/relations'
export type { RelationValue } from './lib/relations'

// Structured errors (client-safe; thrown by the server, parsed by clients).
export { CMS_ERROR_CODES, CmsError, isCmsError, statusForCode } from './errors'
export type { CmsErrorCode, CmsErrorJson } from './errors'

// Framework-agnostic UI helpers shared by React, Svelte, and custom view layers.
export {
  isCmsMediaUrl,
  withMediaParams,
  mediaSrcSet,
  mediaImgAttrs,
  isVideoUrl,
  buildDocsSidebarTree,
  escapeHtml,
  renderMarkdownToHtml,
  renderBlockToHtml,
  renderBlocksToHtml,
  canWithSession,
  createCmsAuthStore,
} from './lib/ui'
export type {
  MediaImgOptions,
  MediaImgAttributes,
  NavItem,
  DocPage,
  DocsSidebarGroup,
  CmsAuthStore,
} from './lib/ui'

// Headless document-editor state machine (framework-agnostic). Tracks the
// baseline and dirty state, save (a patch, with optimistic-concurrency /
// conflict handling), the document's state and actions, and reload flows. All
// server calls and post-mutation settle steps are injected via the transport
// interface and onSettled callback.
export { createDocEditorStore, docPatch } from './lib/doc-editor'
export type {
  DocEditorStatus,
  DocEditorSaveArgs,
  DocEditorSaveResult,
  DocEditorSnapshot,
  DocEditorActArgs,
  DocEditorActResult,
  DocEditorTransport,
  DocEditorError,
  DocEditorState,
  DocEditorStore,
  CreateDocEditorOptions,
} from './lib/doc-editor'

// The schema's document checks (client-safe): the write path runs them, and
// so can a form before it saves.
export { schemaIssues } from './lib/validation'
export type { SchemaIssue } from './lib/validation'

// Lightweight, framework-agnostic feature flags (client-safe). Resolve on the
// server from the request session, ship the booleans, read them via the store.
export { flagEnabled, resolveFlags, createFlagsStore } from './flags'
export type {
  FlagAudience,
  FlagContext,
  FlagRule,
  ResolvedFlags,
  FlagsStore,
} from './flags'

// Serializable runtime field definitions and safe additive evolution.
export {
  dataFieldTypes,
  dataFieldSchema,
  dataFieldsSchema,
  compareFieldDefinitions,
  applyFieldAdditions,
  DATA_FIELD_MAX_DEPTH,
  DATA_FIELD_MAX_COUNT,
} from './data-fields'
export type { DataField, FieldDefinitionChanges } from './data-fields'
