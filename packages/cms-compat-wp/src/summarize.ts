import type { EvacuateWpResult } from '@tanstack/cms-migrate-wp'
import type { WpCollectionSummary, WpImportSummary } from './types.ts'

/**
 * Reduce a full {@link EvacuateWpResult} to the counts and per-collection
 * breakdown the import wizard shows. Pure — no I/O — so it is unit-testable
 * without touching a WordPress site.
 */
export function summarizeEvacuation(result: EvacuateWpResult): WpImportSummary {
  const perCollection = new Map<string, number>()
  for (const doc of result.documents) {
    perCollection.set(
      doc.collection,
      (perCollection.get(doc.collection) ?? 0) + 1,
    )
  }

  const collections: Array<WpCollectionSummary> =
    result.inferredSchemas.collections.map((c) => ({
      collectionName: c.collectionName,
      label: c.label,
      postType: c.postType,
      fieldCount: c.fields.length,
      documentCount: perCollection.get(c.collectionName) ?? 0,
    }))

  return {
    site: {
      title: result.site.title,
      description: result.site.description,
      link: result.site.link,
    },
    entities: result.entitiesCount,
    documents: result.documents.length,
    collections,
    redirects: result.redirects.length,
    media: result.rehostedMedia.length,
    detectedPlugins: result.site.detectedPlugins,
    reportMarkdown: result.humanReviewReportMarkdown,
  }
}
