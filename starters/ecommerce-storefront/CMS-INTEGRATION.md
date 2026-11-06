# CMS integration: E-Commerce Storefront (`ecommerce-storefront`)

Catalog row #8 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

Native commerce built on CMS collections: products, variants with prices and inventory, persisted carts, and orders. Two public ops, `addToCart` and `checkoutCart`, run the storefront flow. A pluggable `PaymentAdapter` handles charging. Customers are never CMS staff (S4).

**CMS features it relies on:** collections with a relation, public `defineOp` ops that call `getAs`, `readDocumentAs` and `commitDocument` as trusted server code, `CmsError`, and staff-only `auth.getUser`.

## Files

- [`starters/ecommerce-storefront/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/ecommerce-storefront/src/cms.config.ts`](./src/cms.config.ts): `registerEcommerceStorefrontCms()`, the ops, and `PaymentAdapter`/`defaultPaymentAdapter`.
- [`starters/ecommerce-storefront/tests/seam.test.ts`](./tests/seam.test.ts): the S1/S4/S5/S6 suite.

## Features used

### Collections and fields

- `product`: `title`, `slug`, and `description`.
- `variant`: `sku`, `product`, `priceCents`, `currency` (select), and `inventory`.
- `cart`: `customerEmail`, and `itemsJson` (textarea holding a JSON array).
- `order`: `orderNumber`, `customerEmail`, `totalCents`, `transactionId`, and `status` (select `paid`/`cancelled`).

### Relations

- `variant.product` is a `relation` to `product`. The ops never populate it.

### Writes, review, and revisions

- Both ops write with `commitDocument`, skipping review because this is trusted server code. Carts and orders are committed with `published: true`.

### Auth, roles, and access

- `auth.getUser` returns an admin only for `x-actor: staff:admin`. Everything else, including `customer:*`, gets `null`, so customers receive `401` from `saveDoc`.

### Custom operations

- `addToCart` (POST, public) checks that the variant is published and that inventory covers the quantity, then appends to `itemsJson`.
- `checkoutCart` (POST, public) totals the cart and calls `payment.charge()`. It throws `Payment declined.` and writes no order on decline; otherwise it commits the order.

## Not used, or left to the app

- **Customer identity.** Both ops take `customerEmail`/`cartId` as input and check no session or cart ownership. Customer auth is left to the app.
- **Order and cart privacy.** These collections have no `collection.access` rules and are published, so the public `list` op (like the older `listPublishedDocuments`) returns orders and customer emails to anonymous callers.
- **Inventory.** Inventory is checked in `addToCart` but checkout never decrements it.
- No media (product images), search, storefront rendering, typed client, MCP, hooks or events (for example `order.created`), AI, or import/export.

## Where the README and code disagree

- The README lists "REST, typed client, MCP" and the `/ask` contract, but only HTTP ops and `invokeAnyOp` are used.
- The README describes "themed public + bespoke cart/checkout shell", but there are no UI files. The catalog's `Media`, `Search`, and `Rendering` cells aren't exercised.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/architecture/actors.md`](../../docs/architecture/actors.md): customer and staff separation.
- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): collection access rules, enforcing access in your own server code.
- [`docs/mcp/operations-registry.md`](../../docs/mcp/operations-registry.md): adding your own operations.
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `getAs`, `readDocumentAs`, `commitDocument`, `populateRelations`.
- [`docs/architecture/events-and-hooks.md`](../../docs/architecture/events-and-hooks.md): for order side effects.
