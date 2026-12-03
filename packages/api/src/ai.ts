/**
 * AI adapters come only from `defineCms({ ai: { textAdapter, imageAdapter } })`.
 * There is no built-in provider: without an adapter the AI operations answer
 * `NOT_CONFIGURED` and the UI hides AI controls (`getAuthSession().ai`).
 *
 * Server-only.
 */
import { cmsLogger, getCmsConfig } from '@tanstack/cms-core'
import {
  CmsError,
  isMissingModule,
  missingPeer,
} from '@tanstack/cms-core/server'
import type { AnyImageAdapter, AnyTextAdapter } from '@tanstack/ai'
import type * as TanstackAi from '@tanstack/ai'

/**
 * Load `@tanstack/ai` (chat, image generation, tool helpers), or throw
 * `NOT_CONFIGURED` naming the package to install. Lives here, not in core, so
 * the engine never reaches for `@tanstack/ai`; `@tanstack/cms-api` is the AI
 * integration surface.
 */
export async function loadTanstackAi(): Promise<typeof TanstackAi> {
  try {
    return await import('@tanstack/ai')
  } catch (e) {
    if (isMissingModule(e, '@tanstack/ai')) {
      throw missingPeer('@tanstack/ai', 'AI features')
    }
    throw e
  }
}

export interface CmsAiCapabilityFlags {
  text: boolean
  image: boolean
}

async function resolve<T>(
  kind: 'textAdapter' | 'imageAdapter',
): Promise<T | null> {
  let factory: (() => unknown) | undefined
  try {
    factory = getCmsConfig().ai?.[kind]
  } catch {
    return null
  }
  if (!factory) return null
  try {
    return ((await factory()) as T | null | undefined) ?? null
  } catch (e) {
    cmsLogger().warn(`[tanstack-cms] ai.${kind} failed:`, e)
    return null
  }
}

/** The configured text adapter, or null. */
export function resolveTextAdapter(): Promise<AnyTextAdapter | null> {
  return resolve<AnyTextAdapter>('textAdapter')
}

/** The configured image adapter, or null. */
export function resolveImageAdapter(): Promise<AnyImageAdapter | null> {
  return resolve<AnyImageAdapter>('imageAdapter')
}

/** Which AI features are available, for gating UI. */
export async function aiCapabilities(): Promise<CmsAiCapabilityFlags> {
  const [text, image] = await Promise.all([
    resolveTextAdapter(),
    resolveImageAdapter(),
  ])
  return { text: Boolean(text), image: Boolean(image) }
}

export async function requireTextAdapter(
  what: string,
): Promise<AnyTextAdapter> {
  const adapter = await resolveTextAdapter()
  if (!adapter) {
    throw new CmsError(
      `${what} needs a text model. Pass ai.textAdapter to defineCms.`,
      'NOT_CONFIGURED',
    )
  }
  return adapter
}

export async function requireImageAdapter(): Promise<AnyImageAdapter> {
  const adapter = await resolveImageAdapter()
  if (!adapter) {
    throw new CmsError(
      'Image AI is not configured. Pass ai.imageAdapter to defineCms.',
      'NOT_CONFIGURED',
    )
  }
  return adapter
}
