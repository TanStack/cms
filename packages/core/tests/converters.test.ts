import { describe, expect, it } from 'vitest'
import {
  lexicalToBlocks,
  lexicalToMarkdown,
  // @ts-expect-error -- zero-dependency .mjs migration scripts
} from '../../../.claude/skills/payload-to-tanstack-cms/scripts/lexical-to-markdown.mjs'
import {
  portableTextToBlocks,
  portableTextToMarkdown,
  // @ts-expect-error -- zero-dependency .mjs migration scripts
} from '../../../.claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs'
import {
  mdxToBlocks,
  mdxToMarkdown,
  // @ts-expect-error -- zero-dependency .mjs migration scripts
} from '../../../.claude/skills/astro-starlight-to-tanstack-cms/scripts/mdx-to-markdown.mjs'
import {
  htmlToBlocks,
  htmlToMarkdown,
  // @ts-expect-error -- zero-dependency .mjs migration scripts
} from '../../../.claude/skills/wordpress-to-tanstack-cms/scripts/html-to-markdown.mjs'

describe('migration converters (GFM tables & structured CMS blocks)', () => {
  it('converts Lexical tables and custom blocks into Markdown and typed CMS blocks', () => {
    const lexical = {
      root: {
        type: 'root',
        children: [
          {
            type: 'heading',
            tag: 'h2',
            children: [{ type: 'text', text: 'Storage Comparison' }],
          },
          {
            type: 'table',
            children: [
              {
                type: 'tablerow',
                children: [
                  {
                    type: 'tablecell',
                    children: [{ type: 'text', text: 'Backend' }],
                  },
                  {
                    type: 'tablecell',
                    children: [{ type: 'text', text: 'ACID' }],
                  },
                ],
              },
              {
                type: 'tablerow',
                children: [
                  {
                    type: 'tablecell',
                    children: [{ type: 'text', text: 'SQLite' }],
                  },
                  {
                    type: 'tablecell',
                    children: [{ type: 'text', text: 'Yes' }],
                  },
                ],
              },
            ],
          },
          {
            type: 'block',
            fields: {
              blockType: 'callout',
              tone: 'tip',
              title: 'Zero Config',
              content: 'Uses node:sqlite.',
            },
          },
        ],
      },
    }

    const md = lexicalToMarkdown(lexical)
    expect(md).toContain('| Backend | ACID |')
    expect(md).toContain('| SQLite | Yes |')
    expect(md).toContain('> [!TIP]')

    const blocks = lexicalToBlocks(lexical)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatchObject({ _type: 'richText' })
    expect(blocks[1]).toEqual({
      _type: 'callout',
      tone: 'tip',
      title: 'Zero Config',
      markdown: 'Uses node:sqlite.',
    })
  })

  it('converts Portable Text tables, callouts, and columns into Markdown and blocks', () => {
    const pt = [
      {
        _type: 'block',
        style: 'h2',
        children: [{ _type: 'span', text: 'Overview' }],
      },
      {
        _type: 'table',
        rows: [{ cells: ['Key', 'Value'] }, { cells: ['Mode', 'WAL'] }],
      },
      {
        _type: 'callout',
        tone: 'warning',
        title: 'Heads up',
        text: 'Check your schema.',
      },
      {
        _type: 'columns',
        left: 'Left column prose',
        right: 'Right column prose',
      },
    ]

    const md = portableTextToMarkdown(pt)
    expect(md).toContain('| Key | Value |')
    expect(md).toContain('> [!WARNING]')

    const blocks = portableTextToBlocks(pt)
    expect(blocks.map((b: any) => b._type)).toEqual([
      'richText',
      'callout',
      'columns',
    ])
  })

  it('converts MDX Aside, Card, and TabItem components into GFM and typed blocks', () => {
    const mdx = `import { Aside, Card } from '@astrojs/starlight/components'

# Welcome

<Aside type="caution" title="Careful">
  Mind the gap.
</Aside>

<Card title="Quick Start">
  Run pnpm dev.
</Card>`

    const res = mdxToMarkdown(mdx)
    expect(res.markdown).toContain('> [!CAUTION]')
    expect(res.markdown).toContain('### Quick Start')
    expect(res.components).toEqual(['Aside', 'Card'])
    expect(mdxToBlocks(mdx).some((b: any) => b._type === 'callout')).toBe(true)
  })

  it('converts Gutenberg HTML tables, figure captions, and columns into GFM and blocks', () => {
    const html = `<!-- wp:paragraph -->
<p>Intro paragraph.</p>
<!-- /wp:paragraph -->

<!-- wp:table -->
<figure class="wp-block-table"><table><thead><tr><th>Col 1</th><th>Col 2</th></tr></thead><tbody><tr><td>A</td><td>B</td></tr></tbody></table><figcaption>Table caption</figcaption></figure>
<!-- /wp:table -->

<!-- wp:columns -->
<div class="wp-block-columns">
<!-- wp:column --><p>Left side</p><!-- /wp:column -->
<!-- wp:column --><p>Right side</p><!-- /wp:column -->
</div>
<!-- /wp:columns -->`

    const md = htmlToMarkdown(html)
    expect(md).toContain('| Col 1 | Col 2 |')
    expect(md).toContain('| A | B |')
    expect(md).toContain('*Table caption*')

    const blocks = htmlToBlocks(html)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]?._type).toBe('richText')
    expect(blocks[1]).toEqual({
      _type: 'columns',
      left: 'Left side',
      right: 'Right side',
    })
  })
})
