/**
 * The plugin's **definition**: the WP Import admin nav + route, as pure data.
 *
 * This module imports no server-only code (no ops, no migration engine), so it
 * is safe to load wherever the CMS definition is reachable — including a client
 * bundle and the Vite config. Import it through the `/definition` subpath
 * (`@tanstack/cms-compat-wp/definition`) from `cms.definition.ts`.
 */
// Import from the `/definition` subpath, not the package root: this module is
// reached at Vite-config-load time (through the app's `cms.definition.ts`),
// where Vite bundles subpath workspace imports but externalizes root ones.
import { definePluginDefinition } from '@tanstack/cms-core/definition'
import { route } from '@tanstack/virtual-file-routes'
import { commentsCollection } from './features/comments.ts'
import { formSubmissionsCollection } from './features/forms.ts'
import { taxonomyCollection } from './features/taxonomy.ts'
import type {
  Collection,
  CmsPluginDefinition,
} from '@tanstack/cms-core/definition'
import type { CompatWpPluginConfig } from './types.ts'

/** Default admin route (under the admin base) for the import wizard. */
export const DEFAULT_IMPORT_ROUTE = '/wp-import'

/**
 * Build the WordPress-compatibility plugin **definition** (admin nav + route).
 * List it in `defineCmsDefinition({ plugins })` so the wizard route builds.
 */
export function createCompatWpDefinition(
  config: CompatWpPluginConfig = {},
): CmsPluginDefinition {
  const importRoute = config.importRoute ?? DEFAULT_IMPORT_ROUTE
  // The wizard route file ships with this package; the app's `createRoutes`
  // (run in the Vite config, in Node) copies it under the admin base at build
  // time. Resolved with the standard `URL` API rather than `node:url`, so this
  // module stays import-safe in a client bundle — the path is only used in Node.
  const wizardFile = decodeURIComponent(
    new URL('./admin/wp-import.tsx', import.meta.url).pathname,
  )
  // WP-shaped collections, added on demand. Their inboxes and moderation run
  // through the standard content list (each has a `status` field).
  const collections: Array<Collection> = []
  if (config.comments) collections.push(commentsCollection())
  if (config.forms) collections.push(formSubmissionsCollection())
  if (config.taxonomy) collections.push(taxonomyCollection())

  return definePluginDefinition({
    name: config.name ?? 'compat-wp',
    ...(collections.length ? { collections } : {}),
    adminNav: [
      {
        label: config.importLabel ?? 'WP Import',
        to: importRoute,
        permission: 'settings.manage',
      },
    ],
    adminRoutes: [route(importRoute, wizardFile)],
  })
}
