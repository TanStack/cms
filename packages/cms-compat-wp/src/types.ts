/** Configuration for {@link createCompatWpDefinition} / {@link createCompatWpPlugin}. */
export interface CompatWpPluginConfig {
  /** Plugin name (default `compat-wp`). */
  name?: string
  /** Admin-nav label for the import wizard (default `WP Import`). */
  importLabel?: string
  /** Route path under the admin base for the wizard (default `/wp-import`). */
  importRoute?: string
  /** Add the public-comments collection (moderated via the content list). */
  comments?: boolean
  /** Add the form-submissions (lead capture) collection. */
  forms?: boolean
  /** Add the taxonomy-terms (categories/tags) collection. */
  taxonomy?: boolean
}

/** One inferred collection in an import preview. */
export interface WpCollectionSummary {
  collectionName: string
  label: string
  postType: string
  fieldCount: number
  documentCount: number
}

/** A dry-run summary of what importing a WordPress site would produce. */
export interface WpImportSummary {
  site: { title: string; description: string; link: string }
  /** Total source entities parsed (posts, pages, attachments, terms, …). */
  entities: number
  /** Documents that would be created. */
  documents: number
  /** Inferred collections, with how many documents land in each. */
  collections: Array<WpCollectionSummary>
  /** 301/302 redirects that would be generated from old permalinks. */
  redirects: number
  /** Media files that would be rehosted. */
  media: number
  /** WordPress plugins detected on the source (hints at which skills apply). */
  detectedPlugins: Array<string>
  /** The engine's human-review report, as Markdown. */
  reportMarkdown: string
}
