export type FilterValue = string | number | boolean | null
export type Filter =
  | { field: string; eq: FilterValue }
  | { field: string; in: Array<FilterValue> }
  | { field: string; range: { min?: number; max?: number } }
  | { field: string; prefix: string }
  | { field: string; text: string }
  | { and: Array<Filter> }
  | { or: Array<Filter> }
  | { not: Filter }

export type FacetDefinition =
  | { type: 'exact' }
  | { type: 'range'; buckets?: ReadonlyArray<number>; quantiles?: number }
  | { type: 'hierarchy'; separator?: string }
export interface SearchField {
  type: 'string' | 'number' | 'boolean'
  facet?: true | FacetDefinition
  searchable?: boolean
  scalar?: boolean
}
export type FieldRegistry = Readonly<Record<string, SearchField>>
export type SearchSort = 'relevance' | { field: string; dir: 'asc' | 'desc' }
export interface SearchRequest {
  text?: string
  filter?: Filter
  facets?: ReadonlyArray<string>
  sort?: SearchSort
  limit?: number
  offset?: number
}
export interface ValueCount {
  value: FilterValue
  count: number
}
export interface BucketCount {
  bucket: string
  min?: number
  max?: number
  /** Buckets are [min, max), including open-ended buckets. */
  count: number
}
export type FacetCount = ValueCount | BucketCount
export interface SearchResult<Doc> {
  hits: Array<Doc>
  total: number
  facetCounts: Record<string, Array<FacetCount>>
}
export interface QueryPlan {
  filter?: Filter
  terms: ReadonlyArray<string>
  textFields: ReadonlyArray<string>
  sort: SearchSort
  limit: number
  offset: number
}
export interface Queryable<Doc> {
  search: (
    plan: QueryPlan,
    signal?: AbortSignal,
  ) => Promise<{ hits: Array<Doc>; total: number }>
  groupBy: (
    field: string,
    plan: QueryPlan,
    signal?: AbortSignal,
  ) => Promise<Array<ValueCount>>
}
