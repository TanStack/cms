import type { CmsSkillManifest } from '../engine/types'

export const facetedDirectorySkill: CmsSkillManifest = {
  id: '@tanstack/skill-faceted-directory',
  slug: 'faceted-directory',
  version: '0.1.0',
  replacesWpPlugins: [
    'advanced-custom-fields',
    'advanced-custom-fields-pro',
    'custom-post-type-ui',
    'facetwp',
    'wp-grid-builder',
    'search-filter-pro',
  ],
  description:
    'Replaces ACF + CPT UI + FacetWP + WP Grid Builder by bridging @tanstack/cms-core collections directly to @tanstack/search-cms and @tanstack/search-ui-react with filterable facets and AI search.',
  collections: [],
  events: [],
  schedules: [
    {
      id: 'faceted-directory-explorer',
      title: 'Faceted Directory Explorer',
      kind: 'page',
      mode: 'live',
      definition: {
        version: 1,
        initialState: { query: '', category: 'all' },
        rootIds: ['root'],
        nodes: [
          {
            id: 'root',
            type: 'stack',
            props: { gap: 'md' },
            children: ['heading', 'catalogTable'],
          },
          {
            id: 'heading',
            type: 'text',
            props: {
              text: 'Live Faceted Directory powered by @tanstack/search-cms',
            },
            children: [],
          },
          {
            id: 'catalogTable',
            type: 'table',
            props: {
              columns: ['title', 'published'],
            },
            children: [],
            dataSource: `return [];`,
          },
        ],
      },
    },
  ],
  searchConfig: {
    searchableFields: ['title', 'excerpt', 'body'],
    facetTypes: ['select', 'multiselect', 'number', 'boolean'],
    enableAiSearch: true,
  },
  agentTools: [
    'searchFacetedDirectory',
    'configureCollectionFacets',
  ],
  uiBlocks: [
    {
      name: 'facetedCatalog',
      label: 'Faceted Catalog',
      description:
        'Ready-to-style <FacetedCatalog /> component powered by @tanstack/search-cms and @tanstack/search-ui-react.',
      fields: [
        {
          name: 'collection',
          label: 'Target Collection',
          type: 'text',
          required: true,
          defaultValue: 'posts',
        },
        {
          name: 'enableAiSearch',
          label: 'Enable AI Search Bar',
          type: 'boolean',
          defaultValue: true,
        },
      ],
      componentTemplate: `export interface FacetedCatalogProps {
  collection: string
  enableAiSearch?: boolean
}

export function FacetedCatalog({
  collection,
  enableAiSearch = true,
}: FacetedCatalogProps) {
  return (
    <section data-cms-block="facetedCatalog" data-collection={collection}>
      {enableAiSearch && (
        <input
          type="search"
          placeholder={\`Search \${collection}...\`}
          aria-label={\`Search \${collection}\`}
        />
      )}
    </section>
  )
}
`,
    },
  ],
  skillMarkdown: `# @tanstack/skill-faceted-directory

Replaces ACF + Custom Post Type UI + FacetWP + WP Grid Builder.

## Capabilities
1. **Search Bridge**: Connects \`@tanstack/cms-core\` collections to \`@tanstack/search-cms\` (\`createCmsSearch\`, \`cmsSearchFields\`).
2. **Automatic Faceting**: Indexes \`select\`, \`multiselect\`, \`number\`, and \`boolean\` fields as filterable facets.
3. **UI Block**: Registers \`<FacetedCatalog />\` with optional \`@tanstack/search-ai\` conversational query bar.
`,
}
