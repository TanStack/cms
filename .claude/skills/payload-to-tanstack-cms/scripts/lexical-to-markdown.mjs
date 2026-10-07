/**
 * Lexical → Markdown.
 *
 * The genuinely-reusable, fiddly half of the Payload → TanStack CMS migration.
 * Payload stores rich text as a Lexical editor state (`root → block nodes →
 * inline nodes`); the TanStack CMS core's `richText` block (and flat richText
 * fields) store a markdown string, rendered with react-markdown + remark-gfm.
 *
 * Standalone, zero-dependency. Import `lexicalToMarkdown(state)`, or run the file
 * directly for a self-test:  node lexical-to-markdown.mjs
 *
 * Coverage: paragraph, heading (h1–h6), quote, list (ordered/unordered) +
 * listitem (nested), horizontalrule, linebreak; inline text with the format
 * bitmask (bold/italic/strikethrough/code), and link. Unknown nodes degrade to
 * their text content rather than being dropped — report them in the gap report.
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
          return '  \n' // two trailing spaces = markdown hard break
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
          // Apply innermost → outermost so wrappers nest correctly.
          if (f & FORMAT.code) t = `\`${t}\``
          if (f & FORMAT.strikethrough) t = `~~${t}~~`
          if (f & FORMAT.italic) t = `*${t}*`
          if (f & FORMAT.bold) t = `**${t}**`
          return t
        }
        default:
          // Unknown inline node — fall back to its text children.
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
    // A listitem may hold inline content and/or nested lists.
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
      // Render the whole list (with nested lists) as a single block so items
      // sit on consecutive lines (a tight markdown list), not separated by
      // blank lines.
      out.push(renderList(node, depth))
      break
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
  // Collapse blank blocks and join with blank lines between blocks.
  return out
    .filter((s) => s !== undefined && s !== null)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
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
  console.log(lexicalToMarkdown(sample))
}
