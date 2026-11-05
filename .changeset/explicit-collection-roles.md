---
'@tanstack/cms-core': minor
'@tanstack/cms-ui-react': minor
'@tanstack/cms-cli': minor
'@tanstack/cms-skills': minor
'@tanstack/cms-migrate-wp': minor
---

A collection's declared content roles are now authoritative. When a collection
sets `summaryField`, `imageField`, or the new `dateField`, `cmsHead` and
`cmsJsonLd` read only that field for the meta description, the social image,
and JSON-LD `datePublished`, even when it's empty for a document; they no
longer fall back to fields named `excerpt`/`description`/…, `hero`/`image`/…,
`publishedDate`/`date`, or the first block's subheading or image. Collections
that don't declare a role keep today's fallbacks for now; they will be removed.

- New `Collection.dateField` role (JSON-LD `datePublished`), `getDateField()`,
  and `getCollectionRoles(collection)`, which resolves the title, slug,
  blocks, image, summary, byline, body, and date roles at once. The on-page
  post editor and the home page's post cards read roles through it.
- `tanstack-cms init`, the skills' collection blueprints (`imageField`,
  `summaryField`, `bylineField`, `bodyField`, `dateField`), and the WordPress
  schema inference now declare roles.

Declare roles in your own collections with the codemod from a TanStack/cms
checkout. It sets each role to the field the fallbacks pick today, so your
pages' tags don't change:

```sh
pnpm codemod explicit-roles --dry /path/to/your/app
pnpm codemod explicit-roles /path/to/your/app
```
