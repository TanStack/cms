/**
 * Structured CMS errors. Every error the engine throws on purpose is a
 * `CmsError` carrying a stable machine-readable `code` and an HTTP `status`,
 * so transports (HTTP API, MCP, server functions) can map them consistently
 * instead of pattern-matching message strings.
 *
 * Client-safe.
 */
export type CmsErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'NOT_CONFIGURED'
  | 'STORAGE_CAPABILITY_MISSING'
  | 'INTERNAL'
  // Released publishing (`defineCms({ publishing: releasedPublishing() })`).
  | 'RELEASE_EMPTY'
  | 'RELEASE_PREFLIGHT_FAILED'
  | 'RELEASE_NOT_FOUND'
  | 'RELEASE_NOT_LATEST'
  | 'PUBLISHING_LIVE_MODE'

const STATUS_BY_CODE: Record<CmsErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  NOT_CONFIGURED: 501,
  STORAGE_CAPABILITY_MISSING: 501,
  INTERNAL: 500,
  // No pending changes to release.
  RELEASE_EMPTY: 409,
  // One or more preflight checks failed; `details` carries the issue list.
  RELEASE_PREFLIGHT_FAILED: 422,
  RELEASE_NOT_FOUND: 404,
  // Rollback target is not the currently-live release (latest-only).
  RELEASE_NOT_LATEST: 409,
  // A release op was called while `publishing` is in live mode.
  PUBLISHING_LIVE_MODE: 409,
}

/** Every error code, for docs and schema generation. */
export const CMS_ERROR_CODES = Object.keys(
  STATUS_BY_CODE,
) as ReadonlyArray<CmsErrorCode>

export interface CmsErrorJson {
  error: {
    code: CmsErrorCode
    message: string
    details?: unknown
  }
}

export class CmsError extends Error {
  readonly code: CmsErrorCode
  readonly status: number
  readonly details?: unknown

  constructor(
    message: string,
    code: CmsErrorCode = 'BAD_REQUEST',
    details?: unknown,
  ) {
    super(message)
    this.name = 'CmsError'
    this.code = code
    this.status = STATUS_BY_CODE[code]
    this.details = details
  }

  toJSON(): CmsErrorJson {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    }
  }
}

export function isCmsError(e: unknown): e is CmsError {
  return (
    e instanceof CmsError ||
    (typeof e === 'object' &&
      e !== null &&
      (e as { name?: unknown }).name === 'CmsError' &&
      typeof (e as { code?: unknown }).code === 'string')
  )
}

/** Normalize anything thrown into a `CmsError` (unknown errors become `INTERNAL`). */
export function toCmsError(e: unknown): CmsError {
  if (isCmsError(e)) return e as CmsError
  if (e instanceof Error) return new CmsError(e.message, 'INTERNAL')
  return new CmsError('Unexpected error', 'INTERNAL')
}

export function statusForCode(code: CmsErrorCode): number {
  return STATUS_BY_CODE[code]
}
