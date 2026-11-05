---
'@tanstack/cms-core': patch
'@tanstack/cms-api': patch
'@tanstack/cms-client': patch
'@tanstack/cms-ui-react': patch
'@tanstack/search-ai': patch
---

Require `@tanstack/ai` 0.71 or later, whose non-streaming `chat()` resolves to `{ text, chunks }` instead of a string. Agent chat, interface generation and `fromTextAdapter` in `@tanstack/search-ai` now read the reply from `text`. Raise the `@tanstack/ai-code-mode`, `@tanstack/ai-isolate-quickjs` and `@tanstack/ai-mcp` peer ranges to the versions the packages are tested against.

`@tanstack/cms-client` now expects `@tanstack/db` 0.15.2, `@tanstack/query-db-collection` 1.4.8 and `@tanstack/query-core` 5.105 or later.
