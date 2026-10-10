# The pick library

A faceted guitar-pick catalog using the optional TanStack Search packages,
a CMS SQLite adapter, and unstyled React controls with example styling.

```sh
pnpm --filter picks dev
```

Open http://localhost:3023. Search `warm strumming`, choose a maker or material
ancestor, set inclusive thickness bounds, change sort order, and paginate.
Facet counts omit their own selections. `/content` is the CMS admin.

The catalog seeds a local `.data/cms.db` on first run. To use an isolated
catalog, set `CMS_DATA_DIR` to another directory. No personal data is used.
Unknown widths, outlines, and scan images are null. The pick silhouettes are
illustrations, not measured geometry for a holder.

## Public seed sources

Names, material families, and nominal gauges are hand-authored from public
catalog pages. Notes are original demo search tags, not measurements or
manufacturer quotations. Honey colors/model selections are representative
catalog options. Source links are included on each result card.

- [Dunlop Tortex](https://www.jimdunlop.com/products/guitar-picks/tortex/): .73, .88, 1.0 mm.
- [Dunlop Jazz family](https://www.jimdunlop.com/products/guitar-picks/jazz/): Jazz III Nylon, 1.38 mm.
- [Ultex Standard](https://www.jimdunlop.com/ultex-standard-pick-1-0mm/): 1.0 mm.
- [Primetone Semi-Round](https://www.jimdunlop.com/products/guitar-picks/primetone/semi-round/): grip, 1.3 mm.
- [Fender Premium Celluloid 351](https://www.fender.com/products/premium-celluloid-picks-351-shape-12-pack): medium, .71 mm.
- [Honey Picks Kirinite](https://www.honey-picks.com/products/kirinite-1-5mm-new): 1.5 and 2.0 mm.
- [fretlook Ebony](https://fretlook.com/collections/accessories/products/ebony-pick): 2.5 mm.

## Optional translation

The regular search path never calls an LLM. For AI translation, set
`SEARCH_AI_ENDPOINT` to your server-side provider endpoint and optionally
`SEARCH_AI_TOKEN` for its bearer token. The endpoint receives JSON
`{ text, fields, instruction }` and returns a **Filter JSON object**. Its output
is validated locally before it can reach the store. Keys remain on the server.

Use the local mock auth switcher to select anonymous, customer, or admin.
The server allows translation only for signed-in users/admins and only when
a provider is configured. The summarization library is admin-only by default;
this demo mounts the translation control. Mock auth is a demonstration tool;
replace it with real server-side session resolution for a deployed app.

```sh
pnpm --filter picks test:lib
pnpm --filter picks test:e2e
pnpm --filter picks test:types
pnpm --filter picks build
```
