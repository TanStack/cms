/**
 * The default code-mode interface runtime: a QuickJS WASM isolate
 * (`@tanstack/ai-isolate-quickjs`) plus TypeScript stripping
 * (`@tanstack/ai-code-mode`). Import this entry only when you enable
 * `interfaces` — it statically pulls those (heavy, WASM) packages, so the core
 * engine stays free of them unless you opt in:
 *
 *   import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
 *   defineCms({ interfaces: { collection: 'interfaces', runtime: quickjsInterfaceRuntime() } })
 *
 * Server-only.
 */
import { createQuickJSIsolateDriver } from '@tanstack/ai-isolate-quickjs'
import { stripTypeScript } from '@tanstack/ai-code-mode'
import type { InterfaceRuntime, IsolateDriver } from './interfaces'

/** The QuickJS + code-mode interface runtime for `defineCms({ interfaces })`. */
export function quickjsInterfaceRuntime(): InterfaceRuntime {
  return {
    createDriver: () => createQuickJSIsolateDriver() as IsolateDriver,
    stripTypeScript,
  }
}
