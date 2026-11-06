import type { DataField, JsonValue } from '@tanstack/cms-core'
import type {
  ApplySkillToBaseResult,
  CmsSkillManifest,
  CollectionBlueprint,
} from '@tanstack/cms-skills'
import type {
  MigrationIrEntity,
  MigrationOptions,
  MigrationRedirect,
  MigrationResult,
} from './migration-contract'

export interface WpTaxonomyTerm {
  domain: string
  slug: string
  name: string
}

export interface WpIrEntity extends MigrationIrEntity {
  wpId: number
  postType: 'post' | 'page' | 'attachment' | 'nav_menu_item' | string
  slug: string
  status: 'publish' | 'draft' | 'future' | 'private'
  publishedAt: string | null
  authorEmail: string
  authorName?: string
  title: string
  rawContent: string
  excerpt: string
  parentWpId?: number
  attachmentUrl?: string
  taxonomies: Array<WpTaxonomyTerm>
  meta: Record<string, unknown>
  legacyPermalink: string
}

export interface WpAcfFieldDefinition {
  key: string
  name: string
  label: string
  type: string
  required?: boolean
  choices?: Record<string, string>
  postType?: string
  subFields?: Array<WpAcfFieldDefinition>
}

export interface WpAcfFieldGroup {
  id: number
  title: string
  targetPostTypes: Array<string>
  fields: Array<WpAcfFieldDefinition>
}

export interface WpSiteMetadata {
  title: string
  description: string
  link: string
  authors: Record<string, { login: string; email: string; displayName: string }>
  acfFieldGroups: Array<WpAcfFieldGroup>
  detectedPlugins: Array<string>
}

export interface DeSoupBlock {
  _type: string
  [key: string]: JsonValue
}

export interface ShortcodeSkillTrigger {
  shortcode: string
  pluginSlug: string
  skillId: string
  attributes: Record<string, string>
  block: DeSoupBlock
}

export interface DeSoupResult {
  markdown: string
  blocks: Array<DeSoupBlock>
  skillTriggers: Array<ShortcodeSkillTrigger>
  mediaUrls: Array<string>
}

export interface InferredCollection {
  postType: string
  collectionName: string
  label: string
  titleField: string
  /** Content roles (see `Collection`), set for post types. */
  imageField?: string
  summaryField?: string
  bylineField?: string
  bodyField?: string
  dateField?: string
  routePrefix: string
  fields: Array<DataField>
}

export interface SchemaInferenceResult {
  collections: Array<InferredCollection>
  baseBlueprints: Array<CollectionBlueprint>
  cmsConfigCode: string
}

export interface RedirectMapping extends MigrationRedirect {
  from: string
  to: string
  statusCode: 301 | 302 | 307
  permanent: boolean
  wpId: number
  postType: string
}

export interface ExtractedSeoMeta {
  metaTitle?: string
  metaDescription?: string
  canonicalUrl?: string
  ogImage?: string
  noIndex?: boolean
  jsonLdType?: 'Article' | 'LocalBusiness' | 'Product' | 'FAQPage' | 'WebPage'
}

export interface RehostedMediaAsset {
  originalUrl: string
  canonicalUrl: string
  markdownUrl: string
  sha256: string
  mime: string
  ext: string
  sizeBytes: number
  width?: number
  height?: number
  deduplicated: boolean
}

export interface MigratedDocument {
  collection: string
  id: string
  wpId: number
  legacyPermalink: string
  newRoutePath: string
  status: 'publish' | 'draft' | 'future' | 'private'
  doc: Record<string, JsonValue>
  seoAuditProposal?: {
    docId: string
    collection: string
    suggestedSeo: Record<string, JsonValue>
    reason: string
  }
}

export interface EvacuationProgressStep {
  stage:
    | 'ingest'
    | 'schema-infer'
    | 'de-soup'
    | 'media-rehost'
    | 'seo-router'
    | 'skills'
    | 'seed-store'
  message: string
  count?: number
}

export interface EvacuateWpOptions extends MigrationOptions<EvacuationProgressStep> {
  /** WXR XML string or file path. */
  wxr?: string
  /** Live WordPress site URL for REST API + Sitemap crawl. */
  url?: string
  /** Optional local uploads directory path. */
  uploadsDir?: string
  /** Output directory when emitting code or JSONL artifacts. */
  outDir?: string
  /** Target mode: 'code' emits static cms.config.ts, 'base' targets dynamic collections. */
  target?: 'code' | 'base'
  /** Automatically detect WP plugins & shortcodes and propose/install matching TanStack Skills. */
  installSkills?: boolean
  /** Custom fetch implementation (for tests or rate-limited environments). */
  fetchFn?: typeof fetch
  /** Custom media byte loader (for local/test fixtures). */
  loadMediaBytes?: (url: string) => Promise<Uint8Array | null>
  /** Custom media uploader (defaults to @tanstack/cms-core saveMedia when available). */
  uploadMediaBytes?: (
    bytes: Uint8Array,
    options: { filename?: string; alt?: string; hintMime?: string },
  ) => Promise<{ id: string; url: string; mime: string; ext: string }>
  /** Progress listener for streaming UI updates. */
  onProgress?: (step: EvacuationProgressStep) => void
}

export interface EvacuateWpResult extends MigrationResult<
  MigratedDocument,
  RedirectMapping,
  EvacuationProgressStep
> {
  site: WpSiteMetadata
  entitiesCount: number
  inferredSchemas: SchemaInferenceResult
  documents: Array<MigratedDocument>
  redirects: Array<RedirectMapping>
  rehostedMedia: Array<RehostedMediaAsset>
  detectedSkills: Array<CmsSkillManifest>
  skillProposals: Array<ApplySkillToBaseResult>
  seoAuditProposals: Array<NonNullable<MigratedDocument['seoAuditProposal']>>
  steps: Array<EvacuationProgressStep>
  humanReviewReportMarkdown: string
}
