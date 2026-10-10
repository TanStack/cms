---
'@tanstack/cms-core': minor
'@tanstack/cms-store-postgres': patch
'@tanstack/search-core': minor
'@tanstack/search-client': minor
'@tanstack/search-headless': minor
'@tanstack/search-ui-react': minor
'@tanstack/search-cms': minor
'@tanstack/search-ai': minor
'@tanstack/flags': minor
---

Add optional faceted search packages with validated JSON filters, refinement
counts, hierarchical and numeric facets, cancellable headless state, accessible
React controls, server-side flags, and provider-injected AI translation.

CMS schemas accept optional facet/search metadata. SQLite and Postgres combine
declared-field text terms, relevance sorting, pagination, and native facet
aggregations while applying CMS read permissions to hits and counts.
