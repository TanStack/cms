import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'
export { HOST_EMBEDDED_CMS_ROUTES } from './cms.definition'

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
        .prepare('SELECT id, email, is_staff FROM host_accounts WHERE id = ?')
        .get(accountId) as
        | { id: string; email: string; is_staff: number }
        | undefined
      if (!row || !row.is_staff) return null
      return { id: row.id, name: row.email, role: 'admin' }
    },
  }

  return defineCms(definition, {
    storage: createPgliteStorage,
    dataDir: options.dataDir,
    blockTypes: [],
    auth,
  })
}
