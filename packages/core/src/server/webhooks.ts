/**
 * Outgoing webhooks for content lifecycle events.
 *
 * Every delivery is a JSON `POST` signed with HMAC-SHA256 over
 * `<timestamp>.<body>` (header `x-cms-signature: sha256=<hex>`), retried with
 * backoff on network errors and 5xx/429 responses. Deliveries never block or
 * fail the write that triggered them; `flushWebhooks()` awaits in-flight
 * deliveries (serverless `waitUntil`, tests).
 */
import { getCmsConfig } from '../config'
import type { CmsWebhook, CmsWebhookEvent } from '../config'
import type { Doc } from '../schema'

export interface WebhookPayload {
  event: CmsWebhookEvent
  collection: string
  id: string
  actor: string
  at: string
  doc?: Doc
}

export interface WebhookDelivery {
  url: string
  ok: boolean
  status?: number
  error?: string
  attempts: number
}

const DEFAULT_EVENTS: ReadonlyArray<CmsWebhookEvent> = [
  'publish',
  'unpublish',
  'delete',
]
const RETRY_DELAYS_MS = [500, 2000]
const TIMEOUT_MS = 10_000

const inFlight = new Set<Promise<unknown>>()

function resolve(value: CmsWebhook['url'] | undefined): string | undefined {
  return typeof value === 'function' ? value() : value
}

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function hmac(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(message)))
}

/** `x-cms-signature` value for a body sent at `timestamp`. */
export async function signWebhook(
  secret: string,
  timestamp: string,
  body: string,
): Promise<string> {
  return `sha256=${await hmac(secret, `${timestamp}.${body}`)}`
}

/**
 * Check an incoming delivery (for receivers written in JS). Rejects
 * timestamps older than `toleranceSeconds` (default 5 minutes) to stop replays.
 */
export async function verifyWebhookSignature(args: {
  secret: string
  body: string
  timestamp: string | null
  signature: string | null
  toleranceSeconds?: number
}): Promise<boolean> {
  if (!args.timestamp || !args.signature) return false
  const age = Math.abs(Date.now() / 1000 - Number(args.timestamp))
  if (!Number.isFinite(age) || age > (args.toleranceSeconds ?? 300)) {
    return false
  }
  const expected = await signWebhook(args.secret, args.timestamp, args.body)
  if (expected.length !== args.signature.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ args.signature.charCodeAt(i)
  }
  return diff === 0
}

/** Deliver one payload to one webhook, with retries. */
export async function deliverWebhook(
  hook: CmsWebhook,
  payload: WebhookPayload,
): Promise<WebhookDelivery> {
  const url = resolve(hook.url)
  if (!url) return { url: '', ok: false, error: 'No URL', attempts: 0 }
  const body = JSON.stringify(payload)
  const secret = resolve(hook.secret)
  const deliveryId = crypto.randomUUID()
  let last: WebhookDelivery = { url, ok: false, attempts: 0 }
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt - 1]))
    }
    const timestamp = String(Math.floor(Date.now() / 1000))
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'tanstack-cms-webhook',
      'x-cms-event': payload.event,
      'x-cms-delivery': deliveryId,
      'x-cms-timestamp': timestamp,
      ...hook.headers,
    }
    if (secret) {
      headers['x-cms-signature'] = await signWebhook(secret, timestamp, body)
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      last = { url, ok: res.ok, status: res.status, attempts: attempt + 1 }
      if (res.ok || (res.status < 500 && res.status !== 429)) return last
    } catch (e) {
      last = {
        url,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        attempts: attempt + 1,
      }
    }
  }
  return last
}

export type CmsEventListener = (payload: WebhookPayload) => void

const eventListeners = new Set<CmsEventListener>()

/**
 * Subscribe to in-process CMS content lifecycle events (`publish`, `unpublish`,
 * `delete`, `change`). Used by the `/api/cms/v1/events` SSE endpoint to push
 * real-time invalidations to `@tanstack/cms-client/db` and live UI clients.
 */
export function subscribeCmsEvents(listener: CmsEventListener): () => void {
  eventListeners.add(listener)
  return () => {
    eventListeners.delete(listener)
  }
}

/** Fan a lifecycle event out to in-process SSE subscribers and configured webhooks. */
export function dispatchWebhooks(
  event: CmsWebhookEvent,
  payload: Omit<WebhookPayload, 'event' | 'at'>,
): void {
  const full: WebhookPayload = {
    event,
    at: new Date().toISOString(),
    ...payload,
  }
  if (event === 'delete') delete full.doc

  for (const listener of eventListeners) {
    try {
      listener(full)
    } catch {
      // Never let a listener break a write
    }
  }

  let hooks: Array<CmsWebhook> | undefined
  try {
    hooks = getCmsConfig().webhooks
  } catch {
    return
  }
  if (!hooks?.length) return
  for (const hook of hooks) {
    if (!(hook.events ?? DEFAULT_EVENTS).includes(event)) continue
    if (hook.collections && !hook.collections.includes(payload.collection)) {
      continue
    }
    const p = deliverWebhook(hook, full)
      .then((result) => {
        if (!result.ok) {
          console.warn(
            `[cms] webhook ${event} → ${result.url} failed after ${result.attempts} attempt(s): ${result.error ?? `HTTP ${result.status}`}`,
          )
        }
      })
      .finally(() => inFlight.delete(p))
    inFlight.add(p)
  }
}

/** Wait for every in-flight webhook delivery to finish. */
export async function flushWebhooks(): Promise<void> {
  while (inFlight.size > 0) await Promise.allSettled([...inFlight])
}
