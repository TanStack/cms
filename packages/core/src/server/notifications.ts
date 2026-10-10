/**
 * Editorial notifications: the last mile on the review / assignment events.
 *
 * A thin, provider-agnostic seam. When a write enters review or a document is
 * assigned, `queueNotification()` hands a `CmsNotification` to the app's
 * `notifications.notify` (email, Slack, …) — in the background, so it never
 * blocks or fails the write (the webhooks precedent). With no `notify`
 * configured it logs each notification to the configured logger (the no-op /
 * console default). `flushNotifications()` awaits in-flight deliveries (tests,
 * serverless `waitUntil`).
 *
 * Server-only.
 */
import { cmsLogger, getCmsConfig } from '../config'
import type { CmsNotification, CmsNotificationsConfig } from '../config'

const inFlight = new Set<Promise<unknown>>()

function settings(): CmsNotificationsConfig | undefined {
  try {
    return getCmsConfig().notifications
  } catch {
    return undefined
  }
}

function enabledFor(
  config: CmsNotificationsConfig | undefined,
  type: CmsNotification['type'],
): boolean {
  if (type === 'review.submitted') return config?.onReviewSubmitted !== false
  if (type === 'document.assigned') return config?.onAssigned !== false
  return true
}

/**
 * Deliver one notification in the background. Resolves immediately; delivery
 * (and any error) is swallowed so it cannot break the triggering write.
 */
export function queueNotification(notification: CmsNotification): void {
  const config = settings()
  if (!enabledFor(config, notification.type)) return
  const notify = config?.notify
  const log = cmsLogger()
  const run = async () => {
    if (!notify) {
      // No-op / console default: a visible record without an email provider.
      log.info?.(
        `[tanstack-cms] notification ${notification.type}: ${notification.title}`,
        notification,
      )
      return
    }
    await notify(notification)
  }
  const p = Promise.resolve()
    .then(run)
    .catch((err) => {
      log.error(
        `[tanstack-cms] notification ${notification.type} failed`,
        err,
      )
    })
    .finally(() => inFlight.delete(p))
  inFlight.add(p)
}

/** Wait for every in-flight notification delivery to finish. */
export async function flushNotifications(): Promise<void> {
  while (inFlight.size > 0) await Promise.allSettled([...inFlight])
}
