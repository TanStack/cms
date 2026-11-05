import { cmsEventScope, runEventDispatch } from '@tanstack/cms-core/server'
import { getCmsConfig, cmsLogger, runWithCmsConfig } from '@tanstack/cms-core'
import type { CmsConfig, ResolvedCmsConfig } from '@tanstack/cms-core'
import { withSchemaRegistry } from './schema-registry.server'

interface Worker {
  config: CmsConfig | ResolvedCmsConfig
  timer: ReturnType<typeof setInterval>
  running?: Promise<void>
  stopped: boolean
}
const workerKey = Symbol.for('tanstack.base.interface-worker')
const host = globalThis as typeof globalThis & { [workerKey]?: Worker }

/** One dispatcher per Base process, including while there are no HTTP requests. */
export function startBaseWorker() {
  const config = cmsEventScope(getCmsConfig())
  if (host[workerKey]?.config === config) return
  if (host[workerKey]) {
    host[workerKey].stopped = true
    clearInterval(host[workerKey].timer)
  }
  const run = () => {
    if (worker.stopped || worker.running) return
    worker.running = runWithCmsConfig(config, () =>
      withSchemaRegistry(true, () => runEventDispatch()),
    )
      .then(() => undefined)
      .catch((error) =>
        cmsLogger().error(
          '[tanstack-base] background event dispatch failed',
          error,
        ),
      )
      .finally(() => {
        worker.running = undefined
      })
  }
  const timer = setInterval(run, 1000)
  timer.unref()
  const worker: Worker = { config, timer, stopped: false }
  host[workerKey] = worker
  run()
}
export async function stopBaseWorker() {
  const worker = host[workerKey]
  if (!worker) return
  worker.stopped = true
  clearInterval(worker.timer)
  await worker.running
  delete host[workerKey]
}
