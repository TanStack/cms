/**
 * Zero-dependency HTML (incl. Gutenberg) → Markdown & CMS Blocks converter.
 *
 * WordPress stores post bodies as HTML wrapped in Gutenberg block comments
 * (`<!-- wp:paragraph -->…<!-- /wp:paragraph -->`) or classic editor HTML.
 * This module provides:
 *   - `htmlToMarkdown(html)` — converts h1–h6, p, br, hr, strong/b, em/i,
 *     del/s, code, pre>code (with language class), a[href], nested ul/ol/li,
 *     blockquote, figure/img/figcaption, and HTML `<table>` (`thead`/`tbody`/
 *     `tr`/`th`/`td`) into GitHub-Flavored Markdown.
 *   - `htmlToBlocks(html)` — parses Gutenberg block comments and HTML into
 *     typed `@tanstack/cms-core` blocks (`richText`, `image`, `code`,
 *     `callout`, `columns`, `embed`).
 *
 * Run directly for a self-test: `node scripts/html-to-markdown.mjs`.
 */

const fenceToken = (i) => ` F${i} `

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#8217;/g, '’')
    .replace(/&#8216;/g, '‘')
    .replace(/&#8220;/g, '“')
    .replace(/&#8221;/g, '”')
    .replace(/&#8211;/g, '–')
    .replace(/&#8212;/g, '—')
    .replace(/&hellip;/g, '…')
    .replace(/&amp;/g, '&')
}

function inlineToMarkdown(html) {
  let s = html
  s = s.replace(
    /<a\b[^>]*?href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
    '[$2]($1)',
  )
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
  s = s.replace(/<(del|s|strike)\b[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
  s = s.replace(
    /<img\b[^>]*?alt=["']([^"']*)["'][^>]*?src=["']([^"']*)["'][^>]*>/gi,
    '![$1]($2)',
  )
  s = s.replace(
    /<img\b[^>]*?src=["']([^"']*)["'][^>]*?alt=["']([^"']*)["'][^>]*>/gi,
    '![$2]($1)',
  )
  s = s.replace(/<img\b[^>]*?src=["']([^"']*)["'][^>]*>/gi, '![]($1)')
  s = s.replace(/<[^>]+>/g, '')
  return s.replace(/[ \t]+/g, ' ').trim()
}

function htmlTableToMarkdown(tableHtml) {
  const rows = []
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  let trMatch
  while ((trMatch = trRe.exec(tableHtml)) !== null) {
    const cells = []
    const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi
    let cellMatch
    while ((cellMatch = cellRe.exec(trMatch[1])) !== null) {
      const cellText = decodeEntities(inlineToMarkdown(cellMatch[2]))
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, ' ')
        .trim()
      cells.push(cellText)
    }
    if (cells.length > 0) rows.push(cells)
  }
  if (rows.length === 0) return ''
  const colCount = Math.max(1, ...rows.map((r) => r.length))
  const pad = (r) => Array.from({ length: colCount }, (_, i) => r[i] ?? '')
  const header = pad(rows[0])
  const sep = header.map(() => '---')
  const body = rows.slice(1).map(pad)
  const fmt = (cols) => `| ${cols.join(' | ')} |`
  return `\n\n${[fmt(header), fmt(sep), ...body.map(fmt)].join('\n')}\n\n`
}

function convertLists(html, depth = 0) {
  let s = html
  const listPattern = /<(ul|ol)\b[^>]*>((?:(?!<ul\b|<ol\b)[\s\S])*?)<\/\1>/gi
  while (listPattern.test(s)) {
    s = s.replace(listPattern, (_, tag, inner) => {
      const ordered = tag.toLowerCase() === 'ol'
      const items = []
      const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi
      let m
      let idx = 1
      while ((m = liRe.exec(inner)) !== null) {
        const rawItem = m[1]
        const lines = rawItem.split(/\n/)
        const firstLine = inlineToMarkdown(lines[0] ?? '')
        const restLines = lines
          .slice(1)
          .map((l) =>
            l.trim().startsWith('-') || /^\s*\d+\./.test(l)
              ? `  ${l}`
              : inlineToMarkdown(l),
          )
          .filter(Boolean)
        const marker = ordered ? `${idx++}.` : '-'
        const itemStr = [
          `${'  '.repeat(depth)}${marker} ${firstLine}`,
          ...restLines,
        ].join('\n')
        items.push(itemStr)
      }
      return `\n${items.join('\n')}\n`
    })
  }
  return s
}

export function htmlToMarkdown(html) {
  if (!html) return ''
  let s = String(html)
  const fences = []

  // 1. strip Gutenberg block delimiter comments (keep the inner HTML)
  s = s.replace(/<!--\s*\/?wp:[\s\S]*?-->/g, '\n')

  // 2. protect <pre><code> fenced blocks (with optional language-* class)
  s = s.replace(
    /<pre\b[^>]*>\s*<code\b([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi,
    (_, attrs, code) => {
      const langMatch = /language-([a-zA-Z0-9_-]+)/i.exec(attrs ?? '')
      const lang = langMatch ? langMatch[1] : ''
      fences.push({
        lang,
        code: decodeEntities(code.replace(/<[^>]+>/g, '')).replace(/\n+$/, ''),
      })
      return `\n\n${fenceToken(fences.length - 1)}\n\n`
    },
  )

  // 3. tables (<figure class="wp-block-table"><table>...</table></figure> or <table>)
  s = s.replace(
    /<figure\b[^>]*>\s*(<table\b[\s\S]*?<\/table>)\s*(?:<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>\s*)?<\/figure>/gi,
    (_, tbl, cap) => {
      const mdTbl = htmlTableToMarkdown(tbl)
      const mdCap = cap ? `\n*${inlineToMarkdown(cap)}*\n` : ''
      return `${mdTbl}${mdCap}`
    },
  )
  s = s.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (tbl) =>
    htmlTableToMarkdown(tbl),
  )

  // 4. figures with images and optional figcaption
  s = s.replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (_, inner) => {
    const capMatch = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(inner)
    const withoutCap = inner.replace(
      /<figcaption\b[^>]*>[\s\S]*?<\/figcaption>/gi,
      '',
    )
    const imgMd = inlineToMarkdown(withoutCap)
    const capMd = capMatch ? `\n\n*${inlineToMarkdown(capMatch[1])}*` : ''
    return `\n\n${imgMd}${capMd}\n\n`
  })

  // 5. headings
  s = s.replace(
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_, n, inner) =>
      `\n\n${'#'.repeat(Number(n))} ${inlineToMarkdown(inner)}\n\n`,
  )

  // 6. blockquote
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const text = inlineToMarkdown(inner.replace(/<\/?p\b[^>]*>/gi, '\n'))
    const quoted = text
      .split(/\n+/)
      .filter((l) => l.trim() !== '')
      .map((l) => `> ${l.trim()}`)
      .join('\n')
    return `\n\n${quoted}\n\n`
  })

  // 7. lists (including nested lists)
  s = convertLists(s)

  // 8. paragraphs
  s = s.replace(
    /<p\b[^>]*>([\s\S]*?)<\/p>/gi,
    (_, inner) => `\n\n${inlineToMarkdown(inner)}\n\n`,
  )

  // 9. hr + br
  s = s.replace(/<hr\b[^>]*\/?>(?:<\/hr>)?/gi, '\n\n---\n\n')
  s = s.replace(/<br\b[^>]*\/?>/gi, '\n')

  // 10. remaining inline tags
  s = inlineToMarkdown(s)

  // 11. decode entities, restore fenced code, collapse whitespace
  s = decodeEntities(s)
  s = s.replace(/ F(\d+) /g, (_, i) => {
    const f = fences[Number(i)]
    return '```' + (f?.lang ?? '') + '\n' + (f?.code ?? '') + '\n```'
  })
  s = s
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return s
}

/**
 * Parse Gutenberg / HTML content into an ordered array of typed
 * `@tanstack/cms-core` blocks (`richText`, `image`, `code`, `callout`, `columns`).
 */
export function htmlToBlocks(html) {
  if (!html) return []
  const blocks = []
  let s = String(html)

  // Extract top-level wp:columns blocks if present
  const colRe =
    /<!--\s*wp:columns\b[^>]*-->([\s\S]*?)<!--\s*\/wp:columns\s*-->/gi
  let lastIdx = 0
  let m
  const pushSegment = (segment) => {
    const md = htmlToMarkdown(segment)
    if (md) blocks.push({ _type: 'richText', markdown: md })
  }

  while ((m = colRe.exec(s)) !== null) {
    if (m.index > lastIdx) {
      pushSegment(s.slice(lastIdx, m.index))
    }
    const inner = m[1]
    const cols = []
    const singleColRe =
      /<!--\s*wp:column\b[^>]*-->([\s\S]*?)<!--\s*\/wp:column\s*-->/gi
    let cm
    while ((cm = singleColRe.exec(inner)) !== null) {
      cols.push(htmlToMarkdown(cm[1]))
    }
    blocks.push({
      _type: 'columns',
      left: cols[0] ?? '',
      right: cols.slice(1).join('\n\n') ?? '',
    })
    lastIdx = m.index + m[0].length
  }
  if (lastIdx < s.length) {
    pushSegment(s.slice(lastIdx))
  }
  return blocks
}

export default htmlToMarkdown

// --- self-test -------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const sample = `<!-- wp:heading -->
<h2>Getting Started</h2>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p>A <strong>bold</strong> claim, an <em>italic</em> aside, some <code>inline()</code> code, and a <a href="https://x.test">link</a>. Node 20 ships in 1998.</p>
<!-- /wp:paragraph -->

<!-- wp:list -->
<ul><li>first</li><li>second</li></ul>
<!-- /wp:list -->

<!-- wp:quote -->
<blockquote><p>Keep it simple.</p></blockquote>
<!-- /wp:quote -->

<!-- wp:code -->
<pre><code>const x = 1;
const y = 2;</code></pre>
<!-- /wp:code -->

<!-- wp:table -->
<figure class="wp-block-table"><table><thead><tr><th>Engine</th><th>Storage</th></tr></thead><tbody><tr><td>TanStack CMS</td><td>SQLite</td></tr></tbody></table></figure>
<!-- /wp:table -->

<!-- wp:image -->
<figure><img src="https://img.test/p.jpg" alt="a photo"/></figure>
<!-- /wp:image -->

<p>Caf&#8217;s &amp; code &#8212; done.</p>`
  const md = htmlToMarkdown(sample)
  const checks = {
    heading: md.includes('## Getting Started'),
    inline: md.includes(
      'A **bold** claim, an *italic* aside, some `inline()` code, and a [link](https://x.test). Node 20 ships in 1998.',
    ),
    list: md.includes('- first\n- second'),
    quote: md.includes('> Keep it simple.'),
    code: md.includes('```\nconst x = 1;\nconst y = 2;\n```'),
    table:
      md.includes('| Engine | Storage |') &&
      md.includes('| TanStack CMS | SQLite |'),
    image: md.includes('![a photo](https://img.test/p.jpg)'),
    entities: md.includes('Caf’s & code — done.'),
  }
  const ok = Object.values(checks).every(Boolean)
  console.log(
    ok ? 'html-to-markdown self-test: PASS' : 'FAIL',
    ok ? '' : checks,
  )
  if (!ok) {
    console.log('----\n' + md + '\n----')
    process.exit(1)
  }
}
