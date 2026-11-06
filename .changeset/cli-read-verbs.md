---
'@tanstack/cms-cli': patch
---

`tanstack-cms atproto publish` reads the document with `getAs` instead of the deprecated `readDocumentAs`. Behaviour is unchanged: it still reads the published document as the public.
