/**
 * Storage connection helpers.
 *
 * Server-only.
 */
import { closeAllStorage } from '../storage'

/** Close all open storage connections (tests, graceful shutdown). */
export async function closeStore(): Promise<void> {
  await closeAllStorage()
}
