/**
 * Publishing strategies: how a publish reaches the public, chosen once for the
 * whole app.
 *
 * Core owns the live record (the `published` flag, revisions). A publishing
 * strategy only decides *when* a publish becomes live:
 *
 * - `livePublishing()` — a publish is live immediately, per document. This is
 *   today's behaviour and the default when `publishing` is not set.
 * - `releasedPublishing()` — a publish marks the document *pending release*
 *   instead of making it live. A single `goLive` then applies every pending
 *   change across all collections in one transaction and records an immutable
 *   Release; the latest Release can be rolled back.
 *
 * Unlike document state, publishing is app-level only (`defineCms({ publishing
 * })`) and has no per-collection override: a release is site-atomic.
 *
 * ```ts
 * defineCms({
 *   documentState: reviewStrategy(),
 *   publishing: releasedPublishing(),
 *   collections: [ /* … *\/ ],
 * })
 * ```
 *
 * Client-safe: this is a descriptor (a `kind` and a `name`), not a callback
 * bundle. The interception that reads `kind` lives server-side, in the effect
 * executor.
 */

export type PublishingKind = 'live' | 'released'

export interface PublishingStrategy {
  readonly kind: PublishingKind
  readonly name: string
}

/** Publish is live immediately, per document — today's behaviour (the default). */
export function livePublishing(): PublishingStrategy {
  return { kind: 'live', name: 'live' }
}

/** Publish marks the document pending release; `goLive` applies them atomically. */
export function releasedPublishing(): PublishingStrategy {
  return { kind: 'released', name: 'released' }
}
