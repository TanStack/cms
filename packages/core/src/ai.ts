/**
 * The `@tanstack/ai` runtime for CMS agent tools. Import this entry only when
 * you enable agent tools / MCP / the content agent — it statically imports
 * `@tanstack/ai`, so the core engine stays free of it unless you opt in:
 *
 *   import { aiRuntime } from '@tanstack/cms-core/ai'
 *   defineCms({ ai: { runtime: aiRuntime(), textAdapter, ... } })
 *
 * Server-only.
 */
import { toolDefinition } from '@tanstack/ai'
import type { CmsAiRuntime } from './config'

/** The `@tanstack/ai` runtime for `defineCms({ ai: { runtime } })`. */
export function aiRuntime(): CmsAiRuntime {
  return { toolDefinition }
}
