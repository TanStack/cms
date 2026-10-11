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
import { getCmsConfig, runWithCmsConfig } from '../config'
import type { CmsConfig, CmsEvent, CmsPlugin, CmsWebhookEvent } from '../config'
import type { Doc } from '../schema'

export type { CmsEvent } from '../config'
export type CmsEventName = CmsWebhookEvent

export type CmsEventListener = (event: CmsEvent) => void

const listeners = new WeakMap<CmsConfig, Set<CmsEventListener>>()

/**
 * Subscribe to content events (`change`, `publish`, `unpublish`, `delete`)
 * emitted after commits in this process. Returns the unsubscribe function.
 * A listener that throws is ignored; it never breaks the write.
 */
export function onCmsEvent(listener: CmsEventListener): () => void {
  const config = getCmsConfig()
  let registered = listeners.get(config)
  if (!registered) {
    registered = new Set()
    listeners.set(config, registered)
  }
  const scoped = registered
  const bound: CmsEventListener = (event) =>
    runWithCmsConfig(config, () => listener(event))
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

/** Emit a content event to every in-process listener and plugin `onEvent` hook. */
export function emitCmsEvent(
  event: CmsEventName,
  payload: { collection: string; id: string; actor: string; doc?: Doc },
): void {
  const full: CmsEvent = { event, at: new Date().toISOString(), ...payload }
  if (event === 'delete') delete full.doc
  const targets = [
    ...(listeners.get(getCmsConfig()) ?? []),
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
