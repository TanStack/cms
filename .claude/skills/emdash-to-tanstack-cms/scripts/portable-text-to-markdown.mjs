/**
 * Zero-dependency Portable Text → Markdown converter.
 *
 * EmDash stores rich text as Portable Text — a structured JSON array of blocks
 * (the Sanity-originated format), the analogue of Payload's Lexical editor state.
 * This walks that array and emits Markdown, so an EmDash `portableText` field
 * becomes the core's markdown `richText` block (rendered by react-markdown +
 * remark-gfm). It is lossy by design and degrades unknown block types to nothing
 * (the migrator reports which types it saw — see KNOWN_BLOCK_TYPES).
 *
 * Portable Text shape it handles:
 *   - block (`_type:"block"`): `style` normal | h1..h6 | blockquote;
 *     `listItem` bullet | number with `level`; `children` spans; `markDefs`.
 *   - span (`_type:"span"`): `text`, `marks` — decorators (strong, em, code,
 *     strike-through, underline) and annotation `_key`s resolved against
 *     `markDefs` (link → [text](href)).
 *   - image / code / gallery blocks → Markdown image / fenced code / image list.
 *
 * Run directly for a self-test: `node scripts/portable-text-to-markdown.mjs`.
 */

export const KNOWN_BLOCK_TYPES = ['block', 'image', 'code', 'gallery']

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
  // 'underline' has no Markdown equivalent → left as plain text (gap)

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
      default:
        break // unknown type → dropped (migrator reports it)
    }
  }
  flushList()
  return parts
    .filter((p) => p !== '')
    .join('\n\n')
    .trim()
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
    { _type: 'mystery', foo: 1 },
  ]
  const md = portableTextToMarkdown(sample)
  const ok =
    md.includes('## Heading') &&
    md.includes('Plain **bold** *italic* `code` [link](https://x.test)') &&
    md.includes('> A quote') &&
    md.includes('- one\n  - nested') &&
    md.includes('1. first') &&
    md.includes('![cat](https://img.test/c.jpg)') &&
    md.includes('*A cat*') &&
    md.includes('```ts\nconst x = 1\n```') &&
    !md.includes('mystery')
  console.log(ok ? 'portable-text-to-markdown self-test: PASS' : 'FAIL')
  if (!ok) {
    console.log('----\n' + md + '\n----')
    process.exit(1)
  }
}
