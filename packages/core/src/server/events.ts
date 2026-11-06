/**
 * The in-process content event bus. Every committed change emits here once;
 * listeners (`onCmsEvent`: cache invalidation, the SSE endpoint) and plugin
 * `onEvent` hooks receive the same `CmsEvent`.
 *
 * Webhooks are no longer delivered from here: they ride the durable
 * transactional outbox (`enqueueWebhooks`, delivered by the dispatcher), so a
 * crash before delivery can't drop one. This bus stays in-process and
 * best-effort for the cache/SSE/plugin listeners that want a live, synchronous
 * signal.
 *
 * Server-only.
 */
import {
  applyPlugins,
  assertEventNames,
  getCmsConfig,
  runWithCmsConfig,
} from '../config'
import type {
  CmsConfig,
  CmsContentEvent,
  CmsEvent,
  CmsPlugin,
  ResolvedCmsConfig,
} from '../config'
import type { Doc } from '../schema'

export type { CmsEvent } from '../config'
/** A name `onCmsEvent` filters on: a `document.*` event. */
export type CmsEventName = CmsContentEvent

export type CmsEventListener = (event: CmsEvent) => void

type AnyCmsConfig = CmsConfig | ResolvedCmsConfig

const listeners = new WeakMap<AnyCmsConfig, Set<CmsEventListener>>()
const eventScopes = new WeakMap<AnyCmsConfig, AnyCmsConfig>()
/** Explicitly share an app's event bus between its request-specific schema configs. */
export function shareCmsEventScope<TConfig extends AnyCmsConfig>(
  config: TConfig,
  owner: AnyCmsConfig,
): TConfig {
  const scope = cmsEventScope(owner)
  eventScopes.set(config, scope)
  // `runWithCmsConfig` scopes to the (cached) normalized config, not `config`.
  eventScopes.set(applyPlugins(config), scope)
  return config
}
/** The stable app identity, also used for SSE connection limits. */
export function cmsEventScope(
  config: AnyCmsConfig = getCmsConfig(),
): AnyCmsConfig {
  return eventScopes.get(config) ?? config
}
const eventDocuments = new WeakMap<CmsEvent, Doc>()
const previousDocuments = new WeakMap<CmsEvent, Doc>()
/** An update may invalidate a document the reader could see before it changed. */
export function cmsEventPreviousDocument(event: CmsEvent): Doc | undefined {
  return previousDocuments.get(event)
}

/** Server-only authorization context, independent of revision retention. */
export function cmsEventDocument(event: CmsEvent): Doc | undefined {
  return eventDocuments.get(event) ?? event.doc
}

/**
 * Subscribe to content events (`document.created`, `document.updated`,
 * `document.published`, `document.unpublished`, `document.deleted`) emitted
 * after commits in this process, optionally only the named ones. The short
 * names (`publish`, `change`, …) were removed and throw. Returns the
 * unsubscribe function. A listener that throws is ignored; it never breaks the write.
 */
export function onCmsEvent(listener: CmsEventListener): () => void
export function onCmsEvent(
  events: CmsEventName | ReadonlyArray<CmsEventName>,
  listener: CmsEventListener,
): () => void
export function onCmsEvent(
  ...args:
    | [CmsEventListener]
    | [CmsEventName | ReadonlyArray<CmsEventName>, CmsEventListener]
): () => void {
  const [names, listener] =
    args.length === 1 ? [undefined, args[0]] : [toArray(args[0]), args[1]]
  if (names) assertEventNames('onCmsEvent', names)
  const config = getCmsConfig()
  const scope = cmsEventScope(config)
  let registered = listeners.get(scope)
  if (!registered) {
    registered = new Set()
    listeners.set(scope, registered)
  }
  const scoped = registered
  const bound: CmsEventListener = (event) => {
    if (names && !names.includes(event.event)) return
    runWithCmsConfig(config, () => listener(event))
  }
  scoped.add(bound)
  return () => {
    scoped.delete(bound)
  }
}

function plugins(): ReadonlyArray<CmsPlugin> {
  try {
    return getCmsConfig().plugins ?? []
  } catch {
    return []
  }
}

function toArray<T>(value: T | ReadonlyArray<T>): ReadonlyArray<T> {
  return Array.isArray(value) ? value : [value as T]
}

/**
 * The events a create or update commit produces, in order:
 * `document.created` or `document.updated`, then `document.published` when
 * the document went live or `document.unpublished` when it came down. The
 * same names and order as the durable outbox.
 */
export function commitEvents(
  before: Doc | null,
  after: Doc,
): Array<CmsContentEvent> {
  const events: Array<CmsContentEvent> = [
    before ? 'document.updated' : 'document.created',
  ]
  const wasPublished = Boolean(before?.published)
  const isPublished = Boolean(after.published)
  if (isPublished && !wasPublished) events.push('document.published')
  if (wasPublished && !isPublished) events.push('document.unpublished')
  return events
}

/** The document was live before and after the commit. */
export function stayedLive(before: Doc | null, after: Doc): boolean {
  return Boolean(before?.published) && Boolean(after.published)
}

/** Emit a content event to every in-process listener and plugin `onEvent` hook. */
export function emitCmsEvent(
  event: CmsContentEvent,
  payload: {
    collection: string
    id: string
    actor: string
    doc?: Doc
    previous?: Doc | null
  },
): void {
  const { previous, ...current } = payload
  const full: CmsEvent = { event, at: new Date().toISOString(), ...current }
  if (previous) previousDocuments.set(full, structuredClone(previous))
  if (event === 'document.deleted') {
    if (payload.doc) eventDocuments.set(full, structuredClone(payload.doc))
    delete full.doc
  }
  const targets = [
    ...(listeners.get(cmsEventScope()) ?? []),
    ...plugins().flatMap((p) => (p.onEvent ? [p.onEvent] : [])),
  ]
  for (const listener of targets) {
    try {
      listener(full)
    } catch {
      // listeners must never break a committed write
    }
  }
}
