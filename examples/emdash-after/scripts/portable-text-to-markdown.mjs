/**
 * Zero-dependency Portable Text → Markdown & CMS Blocks converter.
 *
 * EmDash (and Sanity) store rich text as Portable Text — a structured JSON
 * array of blocks. This module provides:
 *   - `portableTextToMarkdown(value)` — full GitHub-Flavored Markdown
 *     (including GFM tables, callouts/alerts, code fences, images, galleries,
 *     columns, embeds, and inline decorators/annotations).
 *   - `portableTextToBlocks(value)` — an ordered array of typed
 *     `@tanstack/cms-core` blocks (`richText`, `image`, `code`, `callout`,
 *     `columns`, `embed`, `cta`) so structured Portable Text blocks survive
 *     with full fidelity.
 *
 * Run directly for a self-test: `node scripts/portable-text-to-markdown.mjs`.
 */

export const KNOWN_BLOCK_TYPES = [
  'block',
  'image',
  'code',
  'gallery',
  'table',
  'callout',
  'note',
  'alert',
  'columns',
  'embed',
  'cta',
]

const imgUrl = (node) =>
  node?.$media?.url ?? node?.asset?.url ?? node?.asset?._ref ?? node?.url ?? ''

function spanToMarkdown(span, markDefs) {
  let t = span.text ?? ''
  if (t === '') return ''
  const marks = span.marks ?? []
  const defs = Object.fromEntries((markDefs ?? []).map((d) => [d._key, d]))
  const decorators = marks.filter((m) => !defs[m])
  const annotations = marks.filter((m) => defs[m]).map((m) => defs[m])

  // decorators, innermost first
  if (decorators.includes('code')) t = '`' + t + '`'
  if (decorators.includes('strong')) t = '**' + t + '**'
  if (decorators.includes('em')) t = '*' + t + '*'
  if (decorators.includes('strike-through')) t = '~~' + t + '~~'

  // annotations (links) wrap the whole span
  for (const a of annotations) {
    if (a._type === 'link' && a.href) t = `[${t}](${a.href})`
  }
  return t
}

function inline(block) {
  return (block.children ?? [])
    .map((c) => (c._type === 'span' ? spanToMarkdown(c, block.markDefs) : ''))
    .join('')
}

function textBlock(block) {
  const text = inline(block)
  const style = block.style ?? 'normal'
  if (/^h[1-6]$/.test(style)) return '#'.repeat(Number(style[1])) + ' ' + text
  if (style === 'blockquote')
    return text
      .split('\n')
      .map((l) => '> ' + l)
      .join('\n')
  return text
}

function renderPortableTable(block) {
  const rows = block.rows ?? []
  if (rows.length === 0) return ''
  const matrix = rows.map((r) =>
    (Array.isArray(r) ? r : (r.cells ?? [])).map((c) =>
      String(c ?? '')
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, ' ')
        .trim(),
    ),
  )
  const colCount = Math.max(1, ...matrix.map((r) => r.length))
  const pad = (r) => Array.from({ length: colCount }, (_, i) => r[i] ?? '')
  const header = pad(matrix[0])
  const sep = header.map(() => '---')
  const body = matrix.slice(1).map(pad)
  const fmt = (cols) => `| ${cols.join(' | ')} |`
  return [fmt(header), fmt(sep), ...body.map(fmt)].join('\n')
}

function renderCalloutMarkdown(block) {
  const tone = String(
    block.tone ?? block.variant ?? block.type ?? 'note',
  ).toUpperCase()
  const alertType = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'].includes(
    tone,
  )
    ? tone
    : 'NOTE'
  const title = block.title ? `**${block.title}**\n` : ''
  const body = Array.isArray(block.body)
    ? portableTextToMarkdown(block.body)
    : String(block.body ?? block.text ?? block.markdown ?? '')
  const quoted = `${title}${body}`
    .trim()
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')
  return `> [!${alertType}]\n${quoted}`
}

export function portableTextToMarkdown(value) {
  const blocks = Array.isArray(value) ? value : value ? [value] : []
  const parts = []
  let list = []
  const flushList = () => {
    if (list.length) {
      parts.push(list.join('\n'))
      list = []
    }
  }

  for (const block of blocks) {
    if (block?._type === 'block' && block.listItem) {
      const indent = '  '.repeat(Math.max(0, (block.level ?? 1) - 1))
      const marker = block.listItem === 'number' ? '1.' : '-'
      list.push(`${indent}${marker} ${inline(block)}`)
      continue
    }
    flushList()
    switch (block?._type) {
      case 'block':
        parts.push(textBlock(block))
        break
      case 'image': {
        let s = `![${block.alt ?? ''}](${imgUrl(block)})`
        if (block.caption) s += `\n\n*${block.caption}*`
        parts.push(s)
        break
      }
      case 'code': {
        const lang = block.language ?? ''
        parts.push('```' + lang + '\n' + (block.code ?? '') + '\n```')
        break
      }
      case 'gallery':
        parts.push(
          (block.images ?? [])
            .map((im) => `![${im.alt ?? ''}](${imgUrl(im)})`)
            .join('\n\n'),
        )
        break
      case 'table': {
        const tbl = renderPortableTable(block)
        if (tbl) parts.push(tbl)
        break
      }
      case 'callout':
      case 'note':
      case 'alert':
        parts.push(renderCalloutMarkdown(block))
        break
      case 'columns': {
        const left = Array.isArray(block.left)
          ? portableTextToMarkdown(block.left)
          : String(block.left ?? '')
        const right = Array.isArray(block.right)
          ? portableTextToMarkdown(block.right)
          : String(block.right ?? '')
        parts.push([left, right].filter(Boolean).join('\n\n'))
        break
      }
      case 'embed': {
        const url = block.url ?? ''
        const title = block.title ?? url
        parts.push(url ? `[${title}](${url})` : '')
        break
      }
      case 'cta': {
        const heading = block.heading ? `### ${block.heading}\n\n` : ''
        parts.push(
          `${heading}[${block.label ?? 'Learn more'}](${block.href ?? '#'})`,
        )
        break
      }
      default:
        break
    }
  }
  flushList()
  return parts
    .filter((p) => p !== '')
    .join('\n\n')
    .trim()
}

/**
 * Convert Portable Text into an ordered array of typed `@tanstack/cms-core`
 * blocks (`richText`, `image`, `code`, `callout`, `columns`, `embed`, `cta`).
 */
export function portableTextToBlocks(value) {
  const ptBlocks = Array.isArray(value) ? value : value ? [value] : []
  const cmsBlocks = []
  let proseBuffer = []

  const flushProse = () => {
    if (proseBuffer.length === 0) return
    const md = portableTextToMarkdown(proseBuffer)
    proseBuffer = []
    if (md) cmsBlocks.push({ _type: 'richText', markdown: md })
  }

  for (const b of ptBlocks) {
    if (!b) continue
    switch (b._type) {
      case 'image':
        flushProse()
        cmsBlocks.push({
          _type: 'image',
          image: imgUrl(b),
          caption: b.caption ?? b.alt ?? '',
        })
        break
      case 'code':
        flushProse()
        cmsBlocks.push({
          _type: 'code',
          language: b.language ?? '',
          filename: b.filename ?? '',
          code: b.code ?? '',
        })
        break
      case 'callout':
      case 'note':
      case 'alert':
        flushProse()
        cmsBlocks.push({
          _type: 'callout',
          tone: String(b.tone ?? b.variant ?? 'note').toLowerCase(),
          title: String(b.title ?? ''),
          markdown: Array.isArray(b.body)
            ? portableTextToMarkdown(b.body)
            : String(b.body ?? b.text ?? b.markdown ?? ''),
        })
        break
      case 'columns':
        flushProse()
        cmsBlocks.push({
          _type: 'columns',
          left: Array.isArray(b.left)
            ? portableTextToMarkdown(b.left)
            : String(b.left ?? ''),
          right: Array.isArray(b.right)
            ? portableTextToMarkdown(b.right)
            : String(b.right ?? ''),
        })
        break
      case 'embed':
        flushProse()
        cmsBlocks.push({
          _type: 'embed',
          url: String(b.url ?? ''),
          title: String(b.title ?? ''),
          caption: String(b.caption ?? ''),
        })
        break
      case 'cta':
        flushProse()
        cmsBlocks.push({
          _type: 'cta',
          heading: String(b.heading ?? ''),
          label: String(b.label ?? 'Learn more'),
          href: String(b.href ?? '#'),
        })
        break
      default:
        proseBuffer.push(b)
        break
    }
  }
  flushProse()
  return cmsBlocks
}

export default portableTextToMarkdown

// --- self-test -------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const sample = [
    {
      _type: 'block',
      style: 'h2',
      children: [{ _type: 'span', text: 'Heading' }],
    },
    {
      _type: 'block',
      style: 'normal',
      markDefs: [{ _type: 'link', _key: 'L1', href: 'https://x.test' }],
      children: [
        { _type: 'span', text: 'Plain ' },
        { _type: 'span', text: 'bold', marks: ['strong'] },
        { _type: 'span', text: ' ' },
        { _type: 'span', text: 'italic', marks: ['em'] },
        { _type: 'span', text: ' ' },
        { _type: 'span', text: 'code', marks: ['code'] },
        { _type: 'span', text: ' ' },
        { _type: 'span', text: 'link', marks: ['L1'] },
      ],
    },
    {
      _type: 'block',
      style: 'blockquote',
      children: [{ _type: 'span', text: 'A quote' }],
    },
    {
      _type: 'block',
      listItem: 'bullet',
      level: 1,
      children: [{ _type: 'span', text: 'one' }],
    },
    {
      _type: 'block',
      listItem: 'bullet',
      level: 2,
      children: [{ _type: 'span', text: 'nested' }],
    },
    {
      _type: 'block',
      listItem: 'number',
      level: 1,
      children: [{ _type: 'span', text: 'first' }],
    },
    {
      _type: 'image',
      alt: 'cat',
      $media: { url: 'https://img.test/c.jpg' },
      caption: 'A cat',
    },
    { _type: 'code', language: 'ts', code: 'const x = 1' },
    {
      _type: 'table',
      rows: [{ cells: ['Col A', 'Col B'] }, { cells: ['Val 1', 'Val 2'] }],
    },
    {
      _type: 'callout',
      tone: 'tip',
      title: 'Pro Tip',
      text: 'Structured blocks stay typed.',
    },
    { _type: 'mystery', foo: 1 },
  ]
  const md = portableTextToMarkdown(sample)
  const blocks = portableTextToBlocks(sample)
  const ok =
    md.includes('## Heading') &&
    md.includes('Plain **bold** *italic* `code` [link](https://x.test)') &&
    md.includes('> A quote') &&
    md.includes('- one\n  - nested') &&
    md.includes('1. first') &&
    md.includes('![cat](https://img.test/c.jpg)') &&
    md.includes('*A cat*') &&
    md.includes('```ts\nconst x = 1\n```') &&
    md.includes('| Col A | Col B |') &&
    md.includes('> [!TIP]') &&
    blocks.some((b) => b._type === 'callout') &&
    !md.includes('mystery')
  console.log(ok ? 'portable-text-to-markdown self-test: PASS' : 'FAIL')
  if (!ok) {
    console.log('----\n' + md + '\n----')
    process.exit(1)
  }
}
