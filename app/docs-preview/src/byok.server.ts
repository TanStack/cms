/**
 * BYOK (bring-your-own-key) for the AI features, server-only.
 *
 * Two ways to supply an Anthropic key, env var first:
 *   1. `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`) in the environment.
 *   2. A key pasted at runtime in the `/ai-settings` page, stored in the
 *      app's data dir as `byok.json`. Handy for a throwaway local preview.
 *
 * The model defaults to `claude-sonnet-4-6` and is overridable with
 * `DOCS_PREVIEW_MODEL`. When no key resolves, the adapter factory returns
 * `null` and the CMS hides the AI surfaces — search still works.
 *
 * This file is `.server.ts` and only ever imported from server contexts
 * (the `ai.textAdapter` factory and the `/api/byok` server route), so the
 * provider key never reaches the browser bundle.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** The default model; override with `DOCS_PREVIEW_MODEL`. */
export const DEFAULT_MODEL = 'claude-sonnet-4-6'

export function resolveDataDir(): string {
  return (
    process.env.DOCS_PREVIEW_DATA_DIR ||
    process.env.CMS_DATA_DIR ||
    path.join(process.cwd(), '.data')
  )
}

function byokFile(): string {
  return path.join(resolveDataDir(), 'byok.json')
}

/** The runtime key pasted in `/ai-settings`, if any. */
export function getStoredKey(): string | undefined {
  try {
    const file = byokFile()
    if (!existsSync(file)) return undefined
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      anthropicKey?: unknown
    }
    const key = parsed.anthropicKey
    return typeof key === 'string' && key.trim() ? key.trim() : undefined
  } catch {
    return undefined
  }
}

export function setStoredKey(key: string): void {
  const dir = resolveDataDir()
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    byokFile(),
    `${JSON.stringify({ anthropicKey: key.trim() }, null, 2)}\n`,
  )
}

export function clearStoredKey(): void {
  const file = byokFile()
  if (existsSync(file)) writeFileSync(file, `${JSON.stringify({}, null, 2)}\n`)
}

/** Env var first, then the stored runtime key. */
export function resolveAnthropicKey(): string | undefined {
  return (
    process.env.ANTHROPIC_API_KEY ||
    process.env.ANTHROPIC_AUTH_TOKEN ||
    getStoredKey()
  )
}

/** Where the active key came from — for the `/ai-settings` status line. */
export function keySource(): 'env' | 'stored' | 'none' {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)
    return 'env'
  if (getStoredKey()) return 'stored'
  return 'none'
}

export function resolveModel(): string {
  return process.env.DOCS_PREVIEW_MODEL || DEFAULT_MODEL
}
