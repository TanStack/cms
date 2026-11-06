/**
 * The access context's shape: who is reading, with which permissions, and in
 * which read mode. Types only, so client-safe modules (operation and hook
 * signatures) can name it; the builders live in `@tanstack/cms-core/server`.
 */
import type { Permission } from './access'
import type { CmsSession } from './auth'

/**
 * - `live`: only published documents (`published` is true).
 * - `preview`: drafts too, with staged changes overlaid where a read supports it.
 * - `edit`: the working copy, as the editor and agents see it.
 */
export type ReadMode = 'live' | 'preview' | 'edit'

/**
 * Who is reading. Derived from today's `CmsSession` (role plus the optional
 * `session.agent`) for `user`, `agent` and `public`; the trusted kinds
 * (`system`, `scheduler`, `import`) carry the reason they were built with.
 */
export type AccessActor =
  | { kind: 'public' }
  | { kind: 'user'; id: string | null; role: string | null }
  | { kind: 'agent'; agent: string; id: string | null; role: string | null }
  | { kind: 'system'; reason: string }
  | { kind: 'scheduler'; reason: string }
  | { kind: 'import'; reason: string }
  | { kind: 'preview'; tokenId: string }

/** The kinds of trusted actor `systemContext` can build. */
export type TrustedActorKind = 'system' | 'scheduler' | 'import'

/**
 * Everything a read derives its visibility and redaction from. Build one
 * with `publicContext()`, `accessContext({ session })`,
 * `systemContext(reason)` or `previewTokenContext(…)`; never by hand.
 */
export interface AccessContext {
  readonly actor: AccessActor
  readonly permissions: ReadonlyArray<Permission>
  readonly mode: ReadMode
  /**
   * The session collection and field rules are checked against. Absent for
   * trusted and preview contexts, which bypass the rules.
   */
  readonly session?: CmsSession
  /** Published documents are readable whatever the collection's read rule. */
  readonly publicRead: boolean
  /** A preview context sees this one document and nothing else. */
  readonly scope?: { readonly collection: string; readonly docId: string }
}
