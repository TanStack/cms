/**
 * Lexical → Markdown & CMS Blocks converter.
 *
 * Payload stores rich text as a Lexical editor state (`root → block nodes →
 * inline nodes`). This module converts Lexical trees to:
 *   - `lexicalToMarkdown(state)` — full GitHub-Flavored Markdown (including
 *     GFM tables, code fences with language, callouts/banners, uploads/images,
 *     nested lists, and inline formatting).
 *   - `lexicalToBlocks(state)` — an ordered array of typed `@tanstack/cms-core`
 *     blocks (`richText`, `callout`, `code`, `image`, `columns`, `cta`) so
 *     structured Lexical blocks survive without flattening.
 *
 * Standalone, zero-dependency. Run directly for a self-test:
 *   node lexical-to-markdown.mjs
 */

// Lexical text-format bitmask.
const FORMAT = { bold: 1, italic: 2, strikethrough: 4, underline: 8, code: 16 }

/** Render a run of inline nodes to markdown. */
export function inline(nodes = []) {
  return nodes
    .map((n) => {
      if (!n) return ''
      switch (n.type) {
        case 'linebreak':
          return '  \n'
        case 'tab':
          return '\t'
        case 'link':
        case 'autolink': {
          const url = n.fields?.url ?? n.url ?? '#'
          return `[${inline(n.children)}](${url})`
        }
        case 'text': {
          let t = n.text ?? ''
          if (!t) return ''
          const f = n.format ?? 0
          if (f & FORMAT.code) t = `\`${t}\``
          if (f & FORMAT.strikethrough) t = `~~${t}~~`
          if (f & FORMAT.italic) t = `*${t}*`
          if (f & FORMAT.bold) t = `**${t}**`
          return t
        }
        default:
          return inline(n.children)
      }
    })
    .join('')
}

/** Render a `list` node (and any nested lists) to a single markdown string. */
function renderList(node, depth = 0) {
  const ordered = node.listType === 'number'
  const indent = '  '.repeat(depth)
  const lines = []
  ;(node.children ?? []).forEach((li, i) => {
    const marker = ordered ? `${i + 1}.` : '-'
    const nested = []
    const inlineKids = []
    for (const kid of li.children ?? []) {
      if (kid.type === 'list') nested.push(kid)
      else inlineKids.push(kid)
    }
    lines.push(`${indent}${marker} ${inline(inlineKids)}`.trimEnd())
    for (const sub of nested) lines.push(renderList(sub, depth + 1))
  })
  return lines.join('\n')
}

/** Render a Lexical `table` node (`tablerow` → `tablecell`) as a GFM table. */
function renderTable(node) {
  const rows = (node.children ?? []).filter((r) => r?.type === 'tablerow')
  if (rows.length === 0) return ''
  const matrix = rows.map((row) =>
    (row.children ?? [])
      .filter((c) => c?.type === 'tablecell')
      .map((cell) => {
        const text = (cell.children ?? [])
          .map((child) =>
            child.type === 'paragraph'
              ? inline(child.children)
              : inline([child]),
          )
          .join(' ')
          .replace(/\|/g, '\\|')
          .replace(/\r?\n/g, ' ')
          .trim()
        return text
      }),
  )
  const colCount = Math.max(1, ...matrix.map((r) => r.length))
  const padRow = (r) => Array.from({ length: colCount }, (_, i) => r[i] ?? '')
  const header = padRow(matrix[0])
  const sep = header.map(() => '---')
  const body = matrix.slice(1).map(padRow)
  const fmt = (cols) => `| ${cols.join(' | ')} |`
  return [fmt(header), fmt(sep), ...body.map(fmt)].join('\n')
}

function renderCustomBlockToMarkdown(fields = {}) {
  const blockType = fields.blockType ?? fields._type ?? ''
  switch (blockType) {
    case 'banner':
    case 'callout': {
      const style = String(fields.style ?? fields.tone ?? 'note').toUpperCase()
      const alertType = [
        'NOTE',
        'TIP',
        'IMPORTANT',
        'WARNING',
        'CAUTION',
      ].includes(style)
        ? style
        : 'NOTE'
      const content =
        typeof fields.content === 'object'
          ? lexicalToMarkdown(fields.content)
          : String(fields.content ?? fields.markdown ?? fields.text ?? '')
      const title = fields.title ? `**${fields.title}**\n` : ''
      const bodyLines = `${title}${content}`
        .trim()
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')
      return `> [!${alertType}]\n${bodyLines}`
    }
    case 'code': {
      const lang = fields.language ?? ''
      const code = fields.code ?? ''
      return `\`\`\`${lang}\n${code}\n\`\`\``
    }
    case 'mediaBlock':
    case 'image': {
      const url =
        fields.media?.url ??
        fields.image?.url ??
        fields.url ??
        fields.image ??
        ''
      const alt = fields.alt ?? fields.caption ?? ''
      return url ? `![${alt}](${url})` : ''
    }
    case 'columns': {
      const left =
        typeof fields.left === 'object'
          ? lexicalToMarkdown(fields.left)
          : String(fields.left ?? '')
      const right =
        typeof fields.right === 'object'
          ? lexicalToMarkdown(fields.right)
          : String(fields.right ?? '')
      return [left, right].filter(Boolean).join('\n\n')
    }
    case 'cta': {
      const heading = fields.heading ? `### ${fields.heading}\n\n` : ''
      const label = fields.label ?? 'Learn more'
      const href = fields.href ?? '#'
      return `${heading}[${label}](${href})`
    }
    default:
      return String(fields.text ?? fields.markdown ?? '')
  }
}

/** Render one block-level node, pushing markdown lines into `out`. */
function block(node, out, depth = 0) {
  if (!node) return
  switch (node.type) {
    case 'heading': {
      const level = Number(String(node.tag).replace('h', '')) || 1
      out.push(`${'#'.repeat(level)} ${inline(node.children)}`)
      break
    }
    case 'quote':
      out.push(
        inline(node.children)
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n'),
      )
      break
    case 'list':
      out.push(renderList(node, depth))
      break
    case 'table': {
      const tbl = renderTable(node)
      if (tbl) out.push(tbl)
      break
    }
    case 'code': {
      const lang = node.language ?? ''
      const codeText = (node.children ?? [])
        .map((c) => (c.type === 'linebreak' ? '\n' : (c.text ?? '')))
        .join('')
      out.push(`\`\`\`${lang}\n${codeText}\n\`\`\``)
      break
    }
    case 'upload': {
      const url = node.value?.url ?? node.fields?.url ?? node.url ?? ''
      const alt = node.value?.alt ?? node.fields?.alt ?? ''
      if (url) out.push(`![${alt}](${url})`)
      break
    }
    case 'block': {
      const md = renderCustomBlockToMarkdown(node.fields ?? node)
      if (md) out.push(md)
      break
    }
    case 'horizontalrule':
      out.push('---')
      break
    case 'paragraph':
    default:
      out.push(inline(node.children))
  }
}

/** Convert a Lexical editor state (or its `.root`) to a markdown string. */
export function lexicalToMarkdown(state) {
  const root = state?.root ?? state
  if (!root?.children) return ''
  const out = []
  for (const node of root.children) block(node, out)
  return out
    .filter((s) => s !== undefined && s !== null && s !== '')
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Convert a Lexical editor state into an ordered array of typed `@tanstack/cms-core`
 * blocks (`richText`, `callout`, `code`, `image`, `columns`, `cta`), preserving
 * structured block nodes rather than flattening them.
 */
export function lexicalToBlocks(state) {
  const root = state?.root ?? state
  if (!root?.children) return []
  const cmsBlocks = []
  let mdBuffer = []

  const flushRichText = () => {
    const md = mdBuffer
      .filter((s) => s !== undefined && s !== null && s !== '')
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    mdBuffer = []
    if (md) cmsBlocks.push({ _type: 'richText', markdown: md })
  }

  for (const node of root.children) {
    if (!node) continue
    if (node.type === 'code') {
      flushRichText()
      const code = (node.children ?? [])
        .map((c) => (c.type === 'linebreak' ? '\n' : (c.text ?? '')))
        .join('')
      cmsBlocks.push({
        _type: 'code',
        language: node.language ?? '',
        filename: node.filename ?? '',
        code,
      })
      continue
    }
    if (node.type === 'upload') {
      flushRichText()
      cmsBlocks.push({
        _type: 'image',
        image: node.value?.url ?? node.fields?.url ?? node.url ?? '',
        caption: node.value?.alt ?? node.fields?.caption ?? '',
      })
      continue
    }
    if (node.type === 'block') {
      const f = node.fields ?? node
      const bt = f.blockType ?? f._type ?? ''
      if (bt === 'banner' || bt === 'callout') {
        flushRichText()
        cmsBlocks.push({
          _type: 'callout',
          tone: String(f.style ?? f.tone ?? 'note').toLowerCase(),
          title: String(f.title ?? ''),
          markdown:
            typeof f.content === 'object'
              ? lexicalToMarkdown(f.content)
              : String(f.content ?? f.markdown ?? f.text ?? ''),
        })
        continue
      }
      if (bt === 'code') {
        flushRichText()
        cmsBlocks.push({
          _type: 'code',
          language: String(f.language ?? ''),
          filename: String(f.filename ?? ''),
          code: String(f.code ?? ''),
        })
        continue
      }
      if (bt === 'columns') {
        flushRichText()
        cmsBlocks.push({
          _type: 'columns',
          left:
            typeof f.left === 'object'
              ? lexicalToMarkdown(f.left)
              : String(f.left ?? ''),
          right:
            typeof f.right === 'object'
              ? lexicalToMarkdown(f.right)
              : String(f.right ?? ''),
        })
        continue
      }
      if (bt === 'cta') {
        flushRichText()
        cmsBlocks.push({
          _type: 'cta',
          heading: String(f.heading ?? ''),
          label: String(f.label ?? 'Learn more'),
          href: String(f.href ?? '#'),
        })
        continue
      }
    }
    block(node, mdBuffer)
  }
  flushRichText()
  return cmsBlocks
}

export default lexicalToMarkdown

// --- self-test -------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const sample = {
    root: {
      type: 'root',
      children: [
        {
          type: 'heading',
          tag: 'h2',
          children: [{ type: 'text', text: 'Why SQLite' }],
        },
        {
          type: 'paragraph',
          children: [
            { type: 'text', text: 'A ' },
            { type: 'text', text: 'single-file', format: 1 },
            { type: 'text', text: ' database with ' },
            { type: 'text', text: 'zero', format: 2 },
            { type: 'text', text: ' setup. See ' },
            {
              type: 'link',
              fields: { url: 'https://turso.tech' },
              children: [{ type: 'text', text: 'Turso' }],
            },
            { type: 'text', text: '.' },
          ],
        },
        {
          type: 'table',
          children: [
            {
              type: 'tablerow',
              children: [
                {
                  type: 'tablecell',
                  children: [{ type: 'text', text: 'Feature' }],
                },
                {
                  type: 'tablecell',
                  children: [{ type: 'text', text: 'Status' }],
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
                  children: [{ type: 'text', text: 'Built-in' }],
                },
              ],
            },
          ],
        },
        {
          type: 'block',
          fields: {
            blockType: 'banner',
            style: 'tip',
            title: 'Zero deps',
            content: 'Uses node:sqlite out of the box.',
          },
        },
        {
          type: 'list',
          listType: 'bullet',
          children: [
            {
              type: 'listitem',
              children: [{ type: 'text', text: 'portable' }],
            },
            {
              type: 'listitem',
              children: [{ type: 'text', text: 'boring to operate' }],
            },
          ],
        },
      ],
    },
  }
  const md = lexicalToMarkdown(sample)
  const blocks = lexicalToBlocks(sample)
  const ok =
    md.includes('| Feature | Status |') &&
    md.includes('| SQLite | Built-in |') &&
    md.includes('> [!TIP]') &&
    blocks.some((b) => b._type === 'callout')
  if (!ok) {
    console.error('lexical-to-markdown self-test FAILED', { md, blocks })
    process.exit(1)
  }
  console.log(md)
}
