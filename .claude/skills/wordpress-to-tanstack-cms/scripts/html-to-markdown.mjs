/**
 * Zero-dependency HTML (incl. Gutenberg) → Markdown converter.
 *
 * WordPress stores post bodies as HTML. In the block editor (Gutenberg) that
 * HTML is wrapped in block-delimiter comments (`<!-- wp:paragraph -->…
 * <!-- /wp:paragraph -->`); in the classic editor it's plain HTML. This strips
 * the block comments and converts the common HTML tag set to Markdown, so a
 * WordPress body becomes the core's markdown `richText` block (rendered by
 * react-markdown + remark-gfm).
 *
 * Handled: h1–h6, p, br, hr, strong/b, em/i, code, pre>code (fenced), a[href],
 * ul/ol/li (one level), blockquote, img. It is lossy by design — deeply nested
 * structures, tables, and shortcodes degrade (see the gap report) — and unknown
 * tags are stripped to their text. HTML entities are decoded.
 *
 * Run directly for a self-test: `node scripts/html-to-markdown.mjs`.
 */

// placeholder wrapping a fenced-code-block index while block tags are processed;
// restored verbatim at the end (the `F<n>` shape avoids colliding with prose)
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
    .replace(/&amp;/g, '&') // last, so "&amp;lt;" → "&lt;" not "<"
}

// inline-only conversion (no block tags expected inside)
function inlineToMarkdown(html) {
  let s = html
  s = s.replace(
    /<a\b[^>]*?href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
    '[$2]($1)',
  )
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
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
  s = s.replace(/<[^>]+>/g, '') // strip any leftover inline tags
  return s.replace(/[ \t]+/g, ' ').trim()
}

export function htmlToMarkdown(html) {
  if (!html) return ''
  let s = String(html)
  const fences = []

  // 1. strip Gutenberg block delimiter comments (keep the inner HTML)
  s = s.replace(/<!--\s*\/?wp:[\s\S]*?-->/g, '\n')

  // 2. protect <pre><code> fenced blocks (restored verbatim at the end)
  s = s.replace(
    /<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi,
    (_, code) => {
      fences.push(
        decodeEntities(code.replace(/<[^>]+>/g, '')).replace(/\n+$/, ''),
      )
      return `\n\n${fenceToken(fences.length - 1)}\n\n`
    },
  )

  // 3. headings
  s = s.replace(
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_, n, inner) =>
      `\n\n${'#'.repeat(Number(n))} ${inlineToMarkdown(inner)}\n\n`,
  )

  // 4. blockquote (one level)
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const text = inlineToMarkdown(inner.replace(/<\/?p\b[^>]*>/gi, '\n'))
    const quoted = text
      .split(/\n+/)
      .filter((l) => l.trim() !== '')
      .map((l) => `> ${l.trim()}`)
      .join('\n')
    return `\n\n${quoted}\n\n`
  })

  // 5. lists (ordered + unordered, one level)
  const list = (inner, marker) => {
    const items = []
    const re = /<li\b[^>]*>([\s\S]*?)<\/li>/gi
    let m
    while ((m = re.exec(inner)) !== null)
      items.push(`${marker} ${inlineToMarkdown(m[1])}`)
    return `\n\n${items.join('\n')}\n\n`
  }
  s = s.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_, inner) => list(inner, '-'))
  s = s.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_, inner) =>
    list(inner, '1.'),
  )

  // 6. paragraphs
  s = s.replace(
    /<p\b[^>]*>([\s\S]*?)<\/p>/gi,
    (_, inner) => `\n\n${inlineToMarkdown(inner)}\n\n`,
  )

  // 7. hr + br
  s = s.replace(/<hr\b[^>]*\/?>(?:<\/hr>)?/gi, '\n\n---\n\n')
  s = s.replace(/<br\b[^>]*\/?>/gi, '\n')

  // 8. remaining inline tags (standalone images, links, emphasis)
  s = inlineToMarkdown(s)

  // 9. decode entities, restore fenced code, collapse whitespace
  s = decodeEntities(s)
  s = s.replace(/ F(\d+) /g, (_, i) => '```\n' + fences[Number(i)] + '\n```')
  s = s
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return s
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
