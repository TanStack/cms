/**
 * Storage connection helpers.
 *
 * Server-only.
 */
import { defaultSqlitePath } from '../../storage/node-sqlite'
import { closeAllStorage } from '../storage'

/** Path of the default SQLite database (`<dataDir>/cms.db`). */
export function dbFile(): string {
  return defaultSqlitePath()
}

/** Close all open storage connections (tests, graceful shutdown). */
export async function closeStore(): Promise<void> {
  await closeAllStorage()
}
