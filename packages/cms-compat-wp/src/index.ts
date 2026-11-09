/**
 * `@tanstack/cms-compat-wp` — a WordPress-compatibility plugin for TanStack
 * CMS, for teams migrating off WordPress.
 *
 * - **Import wizard:** an in-admin screen (nav + route) that previews a
 *   WordPress import (WXR file or live REST URL) over `@tanstack/cms-migrate-wp`,
 *   showing the inferred collections, document counts, redirects, and detected
 *   plugins — no core changes, all through the plugin seams.
 *
 * ```ts
 * import { defineCms } from '@tanstack/cms-core'
 * import { createCompatWpPlugin } from '@tanstack/cms-compat-wp'
 * import { definition } from './cms.definition'
 *
 * export const cms = defineCms(definition, {
 *   plugins: [createCompatWpPlugin()],
 * })
 * ```
 */
export {
  createCompatWpPlugin,
  createCompatWpDefinition,
  DEFAULT_IMPORT_ROUTE,
} from './connector'
export { wpImportPreviewOp, WP_IMPORT_PREVIEW_OP } from './ops'
export { summarizeEvacuation } from './summarize'
export type {
  CompatWpPluginConfig,
  WpImportSummary,
  WpCollectionSummary,
} from './types'
