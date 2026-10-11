---
'@tanstack/cms-core': patch
'@tanstack/cms-api': patch
---

Expose `resolveStorageAdapter` from the server entry point so distributions can load persisted schema metadata before scheduled publishing runs. Base uses this to install a request-scoped runtime schema and detect stale-schema transactions.

Construct bounded MCP requests from their URL, method, and headers so Node accepts framework request proxies in production.
