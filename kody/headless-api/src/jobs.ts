import {
  runEventDispatch,
  runScheduledPublishing,
} from '@tanstack/cms-core/server'
import { ensureNeonRegistered } from './cms.config'

// Kody jobs (spec §6/D6), declared in package.json#kody.jobs. These are NOT
// in-process timers in the app entry — Kody invokes them on a schedule. Each
// calls the corresponding CMS server export, which resolves the registered
// storage adapter itself (no CMS instance needs to be threaded through).
//
// Jobs register through the SAME Neon path as the app entry (not the `pg`
// path, which cannot load under workerd — §9-U2). A job runtime receives
// `params`, not the fetch handler's `env`, so the DB URL is read via
// `getDatabaseUrl()` (which falls back to `process.env.CMS_DATABASE_URL`); when
// the job shares a warm isolate with a request that already primed the secret,
// the cached value is reused.
//
// Verified public exports from `@tanstack/cms-core/server`:
//   runEventDispatch       — drains the transactional outbox once
//                            (core/src/server/dispatcher.ts)
//   runScheduledPublishing — fires due scheduled publish/unpublish
//                            (core/src/server/store/scheduling.ts)

// cms-outbox-drain — every 5 min
export async function outboxDrain(): Promise<void> {
  ensureNeonRegistered()
  await runEventDispatch()
}

// cms-scheduler-tick — every 5 min
export async function schedulerTick(): Promise<void> {
  ensureNeonRegistered()
  await runScheduledPublishing()
}
