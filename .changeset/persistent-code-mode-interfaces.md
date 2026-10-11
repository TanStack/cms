---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-ui-react': minor
---

Add opt-in persistent code-mode pages and reports: versioned component definitions,
server-side TypeScript data sources and actions, conversational creation, preview,
and CMS review publication. Live views enforce viewer permissions on every run;
private database snapshots recheck source access. Base exposes the shared builder,
renderer, and saved page/report routes without rebuilding the app.

Add reviewed UTC snapshot schedules with current-owner authorization, durable
status and idempotent run receipts, retry/backoff, pause/resume, and manual refresh.
Live interfaces subscribe to CMS events and rerun only affected components. Share
stable event scopes across request-specific configs and recheck SSE session access.
