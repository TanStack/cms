/**
 * The one-call factory: `createCompatWpPlugin(config)` returns a core
 * `CmsPlugin` that adds WordPress-compatibility features for teams migrating
 * off WordPress. It composes the existing `@tanstack/cms-migrate-wp` engine
 * rather than reimplementing it — no core changes.
 *
 * It bundles the import-wizard **definition** (admin nav + route, from
 * `./definition`) with the server-side **runtime** (the preview op). Later
 * features (forms + entries inbox, public comments, taxonomy manager) hang off
 * the same seams.
 */
import { definePlugin } from '@tanstack/cms-core'
import { wpImportPreviewOp } from './ops'
import type { CmsPlugin, CmsPluginDefinition } from '@tanstack/cms-core'

export { createCompatWpDefinition, DEFAULT_IMPORT_ROUTE } from './definition'

/**
 * Wrap a WordPress-compat **definition** into the full runtime `CmsPlugin`,
 * attaching the server-side preview op. `defineCms` requires the runtime
 * plugin to carry the *same* definition object registered in
 * `defineCmsDefinition({ plugins })`, so pass that object in:
 *
 * ```ts
 * // cms.definition.ts
 * export const wp = createCompatWpDefinition()
 * export const definition = defineCmsDefinition({ …, plugins: [wp] })
 * // cms.config.ts
 * export const cms = defineCms(definition, { plugins: [createCompatWpPlugin(wp)] })
 * ```
 *
 * For a single-config app, `defineCms(createCompatWpPlugin(createCompatWpDefinition()))`.
 */
export function createCompatWpPlugin(
  definition: CmsPluginDefinition,
): CmsPlugin {
  return definePlugin({
    definition,
    runtime: { ops: [wpImportPreviewOp] },
  })
}
