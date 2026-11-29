import {
  runEventDispatch,
  runScheduledPublishing,
} from '@tanstack/cms-core/server'
import { ensureRegistered } from './cms.config'

// Kody jobs (spec §6/D6), declared in package.json#kody.jobs. These are NOT
// in-process timers in the app entry — Kody invokes them on a schedule. Each
// calls the corresponding CMS server export, which resolves the registered
// storage adapter itself (no CMS instance needs to be threaded through).
//
// Verified public exports from `@tanstack/cms-core/server`:
//   runEventDispatch       — drains the transactional outbox once
//                            (core/src/server/dispatcher.ts)
//   runScheduledPublishing — fires due scheduled publish/unpublish
//                            (core/src/server/store/scheduling.ts)

// cms-outbox-drain — every 5 min
export async function outboxDrain(): Promise<void> {
  ensureRegistered()
  await runEventDispatch()
}

// cms-scheduler-tick — every 5 min
export async function schedulerTick(): Promise<void> {
  ensureRegistered()
  await runScheduledPublishing()
}
