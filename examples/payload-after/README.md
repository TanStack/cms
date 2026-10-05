# payload-after (placeholder)

The **result** side of the Payload → TanStack CMS migration example.

Goes here: a thin `@tanstack-cms/core` consumer (same shape as
[`../blog`](../blog)) whose `cms.config.ts` is the migrated equivalent of
[`../payload-before`](../payload-before)'s Payload config — collections and fields
mapped over, Lexical documents converted to the block model, Payload hooks/access
rules reworked as server functions/middleware.

Pair it against `payload-before` to show the before/after diff and run the
migration's generated verification checks (row counts, field coverage, query
parity).

> Not built yet.
