/**
 * The one-call factory: `createCompatWpPlugin(definition)` wraps a WP-compat
 * **definition** into the full runtime `CmsPlugin`, attaching the server ops
 * that match the enabled features. It composes the existing
 * `@tanstack/cms-migrate-wp` engine and core store rather than reimplementing
 * them — no core changes.
 *
 * `defineCms` requires the runtime plugin to carry the *same* definition object
 * registered in `defineCmsDefinition({ plugins })`, so pass that object in.
 */
import { definePlugin } from '@tanstack/cms-core'
import { wpImportPreviewOp } from './ops.ts'
import { commentOps } from './features/comment-ops.ts'
import { DEFAULT_COMMENTS_COLLECTION } from './features/comments.ts'
import { formOps } from './features/form-ops.ts'
import { DEFAULT_FORMS_COLLECTION } from './features/forms.ts'
import { redirectOps } from './features/redirect-ops.ts'
import type {
  CmsOpDefinition,
  CmsPlugin,
  CmsPluginDefinition,
} from '@tanstack/cms-core'

export { createCompatWpDefinition, DEFAULT_IMPORT_ROUTE } from './definition.ts'

/**
 * Wrap a WP-compat definition into the full runtime plugin:
 *
 * ```ts
 * // cms.definition.ts
 * export const wp = createCompatWpDefinition({ comments: true, forms: true })
 * export const definition = defineCmsDefinition({ …, plugins: [wp] })
 * // cms.config.ts
 * export const cms = defineCms(definition, { plugins: [createCompatWpPlugin(wp)] })
 * ```
 *
 * The import-preview and apply-redirects ops are always attached; the comment
 * and form ops are attached only when their collections are in the definition
 * (so a submit op never targets a collection the app didn't add).
 */
export function createCompatWpPlugin(
  definition: CmsPluginDefinition,
): CmsPlugin {
  const names = new Set((definition.collections ?? []).map((c) => c.name))
  const ops: Array<CmsOpDefinition> = [wpImportPreviewOp, ...redirectOps]
  if (names.has(DEFAULT_COMMENTS_COLLECTION)) ops.push(...commentOps)
  if (names.has(DEFAULT_FORMS_COLLECTION)) ops.push(...formOps)
  return definePlugin({ definition, runtime: { ops } })
}
