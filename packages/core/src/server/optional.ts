/**
 * Helpers for optional peer dependencies: detect "not installed" and build the
 * actionable error. Core never loads an optional peer itself — capabilities are
 * injected via `defineCms` (storage / ai.runtime / interfaces.runtime). These
 * helpers remain for consumers that load their own peers (e.g. `@tanstack/cms-api`
 * loading `@tanstack/ai` or `@tanstack/ai-mcp`).
 *
 * Server-only.
 */
import { CmsError } from '../errors'

/**
 * Whether `error` (or an error it wraps as `cause`) is a failure to resolve
 * `specifier`, as opposed to an error thrown while the module ran.
 */
export function isMissingModule(error: unknown, specifier: string): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code
    if (
      (code === 'ERR_MODULE_NOT_FOUND' ||
        code === 'MODULE_NOT_FOUND' ||
        /Cannot find (module|package)|Failed to resolve|Failed to load/i.test(
          e.message,
        )) &&
      e.message.includes(specifier)
    ) {
      return true
    }
    e = e.cause
  }
  return false
}

/** The `CmsError` to throw when an optional peer is not installed. */
export function missingPeer(specifier: string, feature: string): CmsError {
  return new CmsError(
    `${feature} needs the optional peer dependency "${specifier}". Install it: npm install ${specifier}`,
    'NOT_CONFIGURED',
  )
}
