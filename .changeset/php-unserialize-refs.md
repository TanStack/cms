---
'@tanstack/cms-migrate-wp': patch
---

Resolve PHP `r:`/`R:` back-references the way PHP numbers them: by value,
not counting array or object keys. Serialized WordPress meta that shares a
value or points back at its own object now unpacks to the right value instead
of a neighbouring key.
