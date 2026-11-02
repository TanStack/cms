import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { defineCms, defineCollection } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'

/**
 * Class #3 Starter: Existing App Adds CMS Later (`existing-app`).
 *
 * Proves Seam S7 (the non-colonizing boundary):
 * 1. Host application already owns its route tree (`/`, `/dashboard`), its
 *    session cookie (`host_saas_session`), and its own database tables
 *    (`host_accounts`).
 * 2. CMS mounts its admin under `/cms-admin` (`adminBasePath: '/cms-admin'`)
 *    with `include: { public: false }` so host routes are never shadowed.
 * 3. CMS reuses the host session cookie via `defineCms({ auth })`.
 * 4. CMS `redirect` collection preserves legacy URLs during cutover.
 */
export const HOST_EMBEDDED_CMS_ROUTES = {
  adminBasePath: '/cms-admin',
  include: {
    public: false,
  },
} as const

export function initHostDatabase(dataDir: string) {
  const dbPath = join(dataDir, 'cms.db')
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE IF NOT EXISTS host_accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      plan TEXT NOT NULL,
      is_staff INTEGER NOT NULL DEFAULT 0
    );
  `)
  return db
}

export function registerExistingAppCms(options: { dataDir: string }) {
  const hostDb = initHostDatabase(options.dataDir)

  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const accountId = request.headers.get('x-host-session')
      if (!accountId) return null
      const row = hostDb
        .prepare(
          'SELECT id, email, is_staff FROM host_accounts WHERE id = ?',
        )
        .get(accountId) as
        | { id: string; email: string; is_staff: number }
        | undefined
      if (!row || !row.is_staff) return null
      return { id: row.id, name: row.email, role: 'admin' }
    },
  }

  return defineCms({
    dataDir: options.dataDir,
    admin: {
      basePath: HOST_EMBEDDED_CMS_ROUTES.adminBasePath,
    },
    collections: {
      blogPost: defineCollection({
        name: 'blogPost',
        label: 'SaaS Blog Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
          { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
          { name: 'body', label: 'Body', type: 'richtext' },
        ],
      }),
      helpArticle: defineCollection({
        name: 'helpArticle',
        label: 'Help Articles',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
          { name: 'category', label: 'Category', type: 'text' },
          { name: 'body', label: 'Body', type: 'richtext' },
        ],
      }),
      redirect: defineCollection({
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
    },
    blockTypes: [],
    auth,
  })
}
