---
'@tanstack/cms-core': minor
'@tanstack/cms-ui-react': minor
'@tanstack/cms-ui-dom': minor
---

**Breaking, and silent:** content roles are no longer guessed from field
names. Pages keep rendering, but collections that don't declare their roles
lose these values with no error:

- `cmsHead` / `cmsJsonLd`: the meta and OpenGraph description, the social
  image, JSON-LD `datePublished`, and the JSON-LD author. They no longer try
  fields named `excerpt`/`description`/`summary`/`subheading`,
  `hero`/`image`/`coverImage`/`featuredImage`/`cover`,
  `publishedDate`/`publishAt`/`date`, or `author`, and no longer take the first
  block's `subheading` or `image`. The title reads only `titleField`, not a
  field named `title` as well.
- The on-page post editor and the home page's post cards: the summary and
  byline. Without a collection, the on-page editor only assumes `title`.
- `getSummaryField()` and `getBylineField()` return only the declared
  `summaryField` / `bylineField`.

What's still inferred is one rule per role, on field types: the first `image`
field is the image, the first `markdown` or `richtext` field (other than the
summary) is the body, the first `blocks` field holds the blocks, and a field
named `slug` is the slug. Everything else must be declared (`summaryField`,
`bylineField`, `dateField`, …).

Built-in blocks read one field name each. `renderBlockToHtml` /
`renderBlocksToHtml` (`@tanstack/cms-ui-dom`) now match the React renderer and
the docs: the `image` block reads `image` (was `src`), the `callout` block
reads `markdown` (was `body`), and the aliases `hero.headline`,
`hero.subheadline`, `richText.body`, `quote.body`, and `quote.author` are gone.
The React `callout` block no longer reads `body`.

To keep today's output, declare the roles the fallbacks used to pick with the
codemod from a TanStack/cms checkout, review the diff, then upgrade:

```sh
pnpm codemod explicit-roles --dry /path/to/your/app
pnpm codemod explicit-roles /path/to/your/app
```

Blocks-only collections have no field to declare for the description or image
that used to come from the first block. Add an `seoField()` (and fill
`seo.description` / `seo.image`), or a summary or image field declared as the
role.
