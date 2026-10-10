/**
 * Shareable draft-preview tokens.
 *
 * A preview token is a single-document-scoped, expiring, read-only credential
 * an editor can hand to an unauthenticated stakeholder so they can view a
 * document's draft/pending version without signing in.
 *
 * Following the API-key precedent (`server/auth.ts`), only a SHA-256 hash of
 * the token is ever stored; the plaintext is returned once at mint time and
 * never persisted. Each token is bound to one `collection`/`docId` and carries
 * an absolute expiry. Tokens are stored through the storage key/value `meta`
 * surface, so every adapter (default `node:sqlite`, libsql, Postgres, D1,
 * markdown) supports them with no adapter changes.
 *
 * Server-only.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { CmsError } from '../errors'
import { getStorage } from './storage'

/** Prefix of every preview token (distinct from `tscms_` API keys). */
export const PREVIEW_TOKEN_PREFIX = 'tscmsp_'

/** Meta key for a token, looked up by its hash on verify. */
const TOKEN_KEY = (hash: string) => `preview-token:${hash}`
/** Meta key mapping a token id → its hash, so revoke/list work without the plaintext. */
const TOKEN_ID_KEY = (id: string) => `preview-token-id:${id}`

/** Default lifetime when the caller does not pass one: 7 days. */
export const DEFAULT_PREVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Hard ceiling on a token's lifetime: 30 days. */
export const MAX_PREVIEW_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** A stored preview token (the plaintext and its hash never appear here). */
export interface PreviewTokenRecord {
  id: string
  collection: string
  docId: string
  /** ISO 8601 absolute expiry. */
  expiresAt: string
  createdAt: string
  /** Who minted it (user id/name), for the audit trail. */
  createdBy: string
  revokedAt?: string
}

/** A minted token's metadata, safe to show in the UI. */
export type PreviewTokenSummary = PreviewTokenRecord

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export interface CreatePreviewTokenInput {
  collection: string
  docId: string
  /** Lifetime in milliseconds; clamped to `MAX_PREVIEW_TTL_MS`. */
  ttlMs?: number
  createdBy?: string
}

/**
 * Mint a preview token for one document. The plaintext `token` is returned
 * once and never stored — only its hash is persisted.
 */
export async function createPreviewToken(
  input: CreatePreviewTokenInput,
): Promise<{ token: string; record: PreviewTokenSummary }> {
  const collection = input.collection.trim()
  const docId = input.docId.trim()
  if (!collection || !docId) {
    throw new CmsError(
      'A preview token needs a collection and document id.',
      'VALIDATION_FAILED',
    )
  }
  const ttl = Math.min(
    Math.max(1, input.ttlMs ?? DEFAULT_PREVIEW_TTL_MS),
    MAX_PREVIEW_TTL_MS,
  )
  const token = `${PREVIEW_TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`
  const hash = hashToken(token)
  const now = Date.now()
  const record: PreviewTokenRecord = {
    id: randomUUID(),
    collection,
    docId,
    expiresAt: new Date(now + ttl).toISOString(),
    createdAt: new Date(now).toISOString(),
    createdBy: input.createdBy?.slice(0, 100) ?? 'human',
  }
  const storage = await getStorage()
  await storage.setMeta(TOKEN_KEY(hash), JSON.stringify(record))
  await storage.setMeta(TOKEN_ID_KEY(record.id), hash)
  return { token, record }
}

function parseRecord(raw: string | null): PreviewTokenRecord | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as PreviewTokenRecord
    if (
      parsed &&
      typeof parsed.id === 'string' &&
      typeof parsed.collection === 'string' &&
      typeof parsed.docId === 'string' &&
      typeof parsed.expiresAt === 'string'
    ) {
      return parsed
    }
  } catch {
    /* fall through */
  }
  return null
}

export type PreviewTokenFailure =
  | 'unknown'
  | 'expired'
  | 'revoked'
  | 'doc-mismatch'

/**
 * Verify a presented token against a collection/doc. Returns the record when
 * valid, unexpired, unrevoked, and bound to exactly this document; otherwise a
 * `reason`. The lookup is by hash, so an invalid token reveals nothing.
 */
export async function verifyPreviewToken(
  token: string | null | undefined,
  collection: string,
  docId: string,
): Promise<
  | { ok: true; record: PreviewTokenRecord }
  | { ok: false; reason: PreviewTokenFailure }
> {
  if (!token || !token.startsWith(PREVIEW_TOKEN_PREFIX)) {
    return { ok: false, reason: 'unknown' }
  }
  const storage = await getStorage()
  const record = parseRecord(await storage.getMeta(TOKEN_KEY(hashToken(token))))
  if (!record) return { ok: false, reason: 'unknown' }
  if (record.revokedAt) return { ok: false, reason: 'revoked' }
  if (Date.parse(record.expiresAt) <= Date.now()) {
    return { ok: false, reason: 'expired' }
  }
  if (record.collection !== collection || record.docId !== docId) {
    return { ok: false, reason: 'doc-mismatch' }
  }
  return { ok: true, record }
}

/** Revoke a token by its id. Returns whether a (non-revoked) token was found. */
export async function revokePreviewToken(id: string): Promise<boolean> {
  const storage = await getStorage()
  const hash = await storage.getMeta(TOKEN_ID_KEY(id))
  if (!hash) return false
  const record = parseRecord(await storage.getMeta(TOKEN_KEY(hash)))
  if (!record) return false
  if (!record.revokedAt) {
    await storage.setMeta(
      TOKEN_KEY(hash),
      JSON.stringify({ ...record, revokedAt: new Date().toISOString() }),
    )
  }
  return true
}
