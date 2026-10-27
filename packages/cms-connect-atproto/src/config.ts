/**
 * Connector configuration helpers: resolve the publish mapping for a
 * collection and apply defaults. Kept separate from `client.ts` so config can
 * be read in environments that never construct a live client.
 */
import type { AtpConnectorConfig, AtpPublishMapping } from './types'

/** The publish mapping for a collection, or null when it isn't configured. */
export function publishMappingFor(
  config: AtpConnectorConfig,
  collection: string,
): AtpPublishMapping | null {
  return config.publish?.[collection] ?? null
}

/** True when the collection is configured and enabled for syndication. */
export function isPublishEnabled(
  config: AtpConnectorConfig,
  collection: string,
): boolean {
  const mapping = publishMappingFor(config, collection)
  return Boolean(mapping && mapping.enabled !== false)
}

/** Fields we probe, in order, for the teaser body when none is configured. */
export const DEFAULT_TEXT_FIELDS = [
  'summary',
  'excerpt',
  'description',
  'subtitle',
  'title',
  'body',
] as const

/** Fields we probe, in order, for an image embed when none is configured. */
export const DEFAULT_IMAGE_FIELDS = [
  'image',
  'cover',
  'coverImage',
  'hero',
  'thumbnail',
  'ogImage',
] as const

/** Default field holding the document slug/path. */
export const DEFAULT_SLUG_FIELD = 'slug'
