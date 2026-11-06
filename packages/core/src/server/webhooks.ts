/**
 * Outgoing webhooks for content lifecycle events.
 *
 * Every delivery is a JSON `POST` signed with HMAC-SHA256 over
 * `<timestamp>.<body>` (header `x-cms-signature: sha256=<hex>`). Deliveries are
 * durable: each one is enqueued as a `webhook` row in the transactional outbox
 * (in the same transaction as the triggering commit) and delivered by the
 * dispatcher with its retry/backoff and dead-letter machinery, so a crash
 * before delivery never loses a webhook. The dispatcher drives delivery via
 * `deliverWebhookOnce` (one attempt; it owns retry/backoff). `deliverWebhook`
 * (standalone, with its own retries) remains for direct calls, tests, and
 * manual replays.
 */
import { getCmsConfig } from '../config'
import { cmsEventMatches } from './events'
import type { CmsEvent, CmsWebhook } from '../config'

/** The JSON body of a delivery: the content event that triggered it. */
export type WebhookPayload = CmsEvent

export interface WebhookDelivery {
  url: string
  ok: boolean
  status?: number
  error?: string
  attempts: number
}

/** Outcome of one HTTP attempt: whether it succeeded and whether a retry helps. */
export interface WebhookAttempt {
  ok: boolean
  /** True for network errors and 5xx/429 responses (worth retrying). */
  retryable: boolean
  status?: number
  error?: string
}

const RETRY_DELAYS_MS = [500, 2000]
const TIMEOUT_MS = 10_000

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

/**
 * Whether `hook` subscribes to this event + collection (per-hook scoping).
 * `stayedLive`: the document was live before and after the commit. Without
 * an `events` list a hook gets what a public site shows changing:
 * publishes, unpublishes, deletes, and updates of a live document.
 */
export function webhookMatches(
  hook: CmsWebhook,
  event: CmsEvent,
  stayedLive = false,
): boolean {
  const subscribed = hook.events
    ? hook.events.some((name) => cmsEventMatches(name, event.event, stayedLive))
    : event.event !== 'document.created' &&
      (event.event !== 'document.updated' || stayedLive)
  if (!subscribed) return false
  if (hook.collections && !hook.collections.includes(event.collection)) {
    return false
  }
  return true
}

/** The configured webhooks subscribed to `event` (empty when none / no config). */
export function matchingWebhooks(
  event: CmsEvent,
  stayedLive = false,
): Array<CmsWebhook> {
  let hooks: Array<CmsWebhook> | undefined
  try {
    hooks = getCmsConfig().webhooks
  } catch {
    return []
  }
  if (!hooks?.length) return []
  return hooks.filter((hook) => webhookMatches(hook, event, stayedLive))
}

/**
 * Deliver one payload to one webhook with a single HTTP attempt (no internal
 * retry). The outbox dispatcher owns retry/backoff and dead-lettering, so this
 * reports only whether the attempt succeeded and whether retrying could help.
 * Signs and headers exactly as {@link deliverWebhook}.
 */
export async function deliverWebhookOnce(
  hook: CmsWebhook,
  payload: WebhookPayload,
  deliveryId: string,
): Promise<WebhookAttempt> {
  const url = resolve(hook.url)
  if (!url) return { ok: false, retryable: false, error: 'No URL' }
  const body = JSON.stringify(payload)
  const secret = resolve(hook.secret)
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
    if (res.ok) return { ok: true, retryable: false, status: res.status }
    return {
      ok: false,
      retryable: res.status >= 500 || res.status === 429,
      status: res.status,
    }
  } catch (e) {
    return {
      ok: false,
      retryable: true,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
