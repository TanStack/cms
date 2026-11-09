/**
 * Taxonomy terms — the categories/tags manager WordPress has but core leaves to
 * relation fields. A hierarchical term collection with a usage `count`, so terms
 * are browsable and editable (via the content list) with WP-style metadata.
 *
 * Definition-safe: `@tanstack/cms-core/definition` subpath only.
 */
import { defineCollection } from '@tanstack/cms-core/definition'

/** Default collection name for taxonomy terms. */
export const DEFAULT_TAXONOMY_COLLECTION = 'wp_terms'

/** Build the taxonomy-terms collection (categories + tags, hierarchical). */
export function taxonomyCollection(
  config: { name?: string; label?: string } = {},
) {
  return defineCollection({
    name: config.name ?? DEFAULT_TAXONOMY_COLLECTION,
    label: config.label ?? 'Taxonomy Terms',
    titleField: 'name',
    admin: { columns: ['taxonomy', 'slug', 'count'] },
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'slug', from: 'name' },
      {
        name: 'taxonomy',
        label: 'Taxonomy',
        type: 'select',
        options: ['category', 'tag'],
        defaultValue: 'category',
      },
      { name: 'parent', label: 'Parent Term', type: 'text', defaultValue: '' },
      {
        name: 'description',
        label: 'Description',
        type: 'textarea',
        defaultValue: '',
      },
      {
        name: 'count',
        label: 'Usage Count',
        type: 'number',
        min: 0,
        defaultValue: 0,
      },
    ],
  })
}
