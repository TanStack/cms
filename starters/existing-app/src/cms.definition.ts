import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'
import type { CreateRoutesSpec } from '@tanstack/cms-ui-react/virtual-routes'

/**
 * Class #3 Starter: Existing App Adds CMS Later (`existing-app`).
 *
 * Proves Seam S7 (the non-colonizing boundary):
 * 1. Host application already owns its route tree (`/`, `/dashboard`), its
 *    session cookie (`host_saas_session`), and its own database tables
 *    (`host_accounts`).
 * 2. CMS mounts its admin under `/cms-admin` (`admin: { basePath }` below)
 *    with `createRoutes(definition, { public: false })` so host routes are
 *    never shadowed.
 * 3. CMS reuses the host session cookie via `defineCms({ auth })`.
 * 4. CMS `redirect` collection preserves legacy URLs during cutover.
 */
/** The spec the host passes to `createRoutes(definition, …)`: admin and API only. */
export const HOST_EMBEDDED_CMS_ROUTES = {
  public: false,
} as const satisfies CreateRoutesSpec

export const definition = defineCmsDefinition({
  admin: {
    basePath: '/cms-admin',
  },
  collections: [
    defineCollection({
      name: 'blogPost',
      label: 'SaaS Blog Posts',
      titleField: 'title',
      bodyField: 'body',
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        { name: 'body', label: 'Body', type: 'richtext' },
      ],
    }),
    defineCollection({
      name: 'helpArticle',
      label: 'Help Articles',
      titleField: 'title',
      bodyField: 'body',
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'category', label: 'Category', type: 'text' },
        { name: 'body', label: 'Body', type: 'richtext' },
      ],
    }),
    defineCollection({
      name: 'redirect',
      label: 'Cutover Redirects',
      titleField: 'from',
      fields: [
        { name: 'from', label: 'Old URL Path', type: 'text', required: true },
        { name: 'to', label: 'New URL Path', type: 'text', required: true },
        {
          name: 'permanent',
          label: 'Permanent (301)',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    }),
  ],
})
