/**
 * `@tanstack/cms-core/definition`: the light CMS definition entry.
 *
 * Safe to import from `vite.config.ts`, the browser, and plain Node: it pulls
 * in no React, no server code, and no Start. A `cms.definition.ts` and its
 * collection modules need nothing else from `@tanstack/cms-core`: the pure
 * authoring helpers and the types collections use are exported here too.
 *
 * Vite's config loader leaves workspace packages to Node, which runs this
 * source with type stripping and no extension resolution. Runtime imports here
 * and in the modules they load must name the `.ts` file; type imports are erased.
 */
export {
  CMS_ROUTE_KEYS,
  SHADOWED_LOCATORS_KEY,
  defineCmsDefinition,
  isCmsDefinition,
} from './lib/definition.ts'
export { normalizePublicPrefix } from './lib/public-prefix.ts'
export type {
  ShadowedLocators,
  CmsDefinition,
  CmsDefinitionCollection,
  CmsDefinitionConfig,
  CmsPluginRoute,
  CmsRouteKey,
  CmsRouteSurface,
} from './lib/definition.ts'
export {
  assetField,
  defineBlock,
  defineCollection,
  defineFieldType,
  definePluginDefinition,
  isBuiltInFieldType,
  isSafeRedirectTarget,
  redirectsCollection,
  seoField,
} from './lib/authoring.ts'
export { defineInterfaceCollection } from './interfaces.ts'
export type {
  AssetMediaKind,
  Block,
  BlockType,
  BuiltInFieldType,
  BeforeCommitHookArgs,
  ChangeHookArgs,
  Collection,
  CollectionAdmin,
  CollectionHooks,
  ContentMigration,
  CustomFieldTypes,
  DefineCollectionInput,
  Doc,
  Field,
  FieldCellProps,
  FieldCondition,
  FieldFacet,
  FieldInputProps,
  FieldOption,
  FieldType,
  FieldTypeDefinition,
  FieldValidator,
  FieldValidatorFn,
  InferBlock,
  InferDoc,
  InferDocFromFields,
  InferFieldValue,
  JsonValue,
  StandardSchemaV1,
  SystemMetadata,
} from './schema.ts'
export type { AssetFieldOptions } from './assets.ts'
export type { LocatorInput, LocatorStrategy } from './locator.ts'
export type {
  AccessRule,
  AccessRuleContext,
  CollectionAccess,
  CollectionAction,
  FieldAccess,
  Permission,
} from './lib/access.ts'
export type {
  CmsAdminConfig,
  CmsAdminNavItem,
  CmsPluginDefinition,
} from './config.ts'
