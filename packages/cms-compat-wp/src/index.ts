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
} from './connector.ts'
export { wpImportPreviewOp, WP_IMPORT_PREVIEW_OP } from './ops.ts'
export { summarizeEvacuation } from './summarize.ts'

// WP-shaped feature collections + ops.
export {
  commentsCollection,
  moderatedStatus,
  COMMENT_STATUSES,
  DEFAULT_COMMENTS_COLLECTION,
} from './features/comments.ts'
export type { CommentStatus } from './features/comments.ts'
export {
  submitCommentOp,
  moderateCommentOp,
  commentOps,
  SUBMIT_COMMENT_OP,
  MODERATE_COMMENT_OP,
} from './features/comment-ops.ts'
export {
  formSubmissionsCollection,
  FORM_STATUSES,
  DEFAULT_FORMS_COLLECTION,
} from './features/forms.ts'
export type { FormStatus } from './features/forms.ts'
export { submitFormOp, formOps, SUBMIT_FORM_OP } from './features/form-ops.ts'
export {
  taxonomyCollection,
  DEFAULT_TAXONOMY_COLLECTION,
} from './features/taxonomy.ts'
export {
  applyRedirectsOp,
  redirectOps,
  APPLY_REDIRECTS_OP,
} from './features/redirect-ops.ts'

export type {
  CompatWpPluginConfig,
  WpImportSummary,
  WpCollectionSummary,
} from './types.ts'
