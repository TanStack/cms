---
'@tanstack/cms-core': patch
---

Internal refactor: engine reads derive their visibility (the published filter, collection and document read rules) and field redaction from one internal access context. Existing read signatures map their `session`, `publishedOnly`, and `publicRead` options onto it and behave as before. No public API change.
