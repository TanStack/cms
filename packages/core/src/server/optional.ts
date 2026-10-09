/**
 * Loaders for optional peer dependencies, so the engine only needs them when
 * a feature that uses them runs.
 *
 * Server-only.
 */
import { CmsError } from '../errors'
import type * as TanstackAi from '@tanstack/ai'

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

/** Load `@tanstack/ai`, or throw `NOT_CONFIGURED` naming the package to install. */
export async function loadTanstackAi(): Promise<typeof TanstackAi> {
  try {
    return await import('@tanstack/ai')
  } catch (e) {
    if (isMissingModule(e, '@tanstack/ai')) {
      throw missingPeer('@tanstack/ai', 'AI features')
    }
    throw e
  }
}
