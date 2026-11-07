/**
 * Resolve the CMS data directory — where the embedded Postgres (PGlite)
 * database and local media live. Engine-neutral: used by the default storage
 * path and the local media adapters.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'

/**
 * The CMS data directory: `defineCms({ dataDir })`, then `$CMS_DATA_DIR`, then
 * `<cwd>/.data`. Trailing slashes are stripped.
 */
export function resolveDataDir(): string {
  let dataDir: string | undefined
  try {
    dataDir = getCmsConfig().dataDir
  } catch {
    // config not registered yet — fall back to the cwd default
  }
  return (
    dataDir ??
    (process.env.CMS_DATA_DIR || undefined) ??
    `${process.cwd()}/.data`
  ).replace(/\/+$/, '')
}
