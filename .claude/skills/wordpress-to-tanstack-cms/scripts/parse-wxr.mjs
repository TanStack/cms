/**
 * Zero-dependency WXR (WordPress eXtended RSS) parser.
 *
 * WXR is WordPress's canonical export format — RSS 2.0 with `wp:` / `content:` /
 * `dc:` namespaced elements, one `<item>` per post / page / attachment. This
 * extracts the fields a migration needs. It is NOT a general XML parser: it
 * relies on WXR's regular, tool-generated shape (one level of `<item>`s,
 * CDATA-wrapped content), which is exactly what WordPress's exporter emits.
 *
 * `parseWxr(xml)` returns `{ site, items }`. Each item:
 *   { id, type, status, title, slug, link, date, creator,
 *     content, excerpt, attachmentUrl, categories[], tags[],
 *     categorySlugs[], tagSlugs[], meta{} }
 * (`categories`/`tags` are term labels; `*Slugs` are the term nicenames.)
 * and `resolveFeaturedImages(items)` returns an `id → attachment URL` map built
 * from each post's `_thumbnail_id` meta.
 *
 * Run directly for a self-test: `node scripts/parse-wxr.mjs` (needs a sibling
 * sample; see the migration example's wordpress-before/export.wxr.xml).
 */

// CDATA payloads (e.g. content:encoded) are returned raw — their inner HTML
// entities are decoded downstream by the HTML→Markdown converter. Plain XML text
// (titles, slugs, attachment URLs) IS entity-escaped, so decode it here.
const stripCdata = (s) => {
  const m = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s)
  if (m) return m[1].trim()
  return s
    .trim()
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&') // last, so "&amp;lt;" → "&lt;"
}

// first <ns:name>…</ns:name> inside `block`, CDATA-unwrapped ('' if absent)
function tag(block, name) {
  const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i').exec(
    block,
  )
  return m ? stripCdata(m[1]) : ''
}

export function parseWxr(xml) {
  const channel = /<channel>([\s\S]*)<\/channel>/i.exec(xml)?.[1] ?? xml

  // channel-level authors: WordPress puts the login in each item's <dc:creator>,
  // but display names live here — build login → display-name for resolution.
  const authors = {}
  const authorRe = /<wp:author>([\s\S]*?)<\/wp:author>/gi
  let a
  while ((a = authorRe.exec(channel)) !== null) {
    const login = tag(a[1], 'wp:author_login')
    const name = tag(a[1], 'wp:author_display_name')
    if (login) authors[login] = name || login
  }

  const site = {
    title: tag(channel, 'title'),
    description: tag(channel, 'description'),
    link: tag(channel, 'link'),
    authors,
  }

  const items = []
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi
  let m
  while ((m = itemRe.exec(channel)) !== null) {
    const b = m[1]

    const categories = []
    const tags = []
    const categorySlugs = []
    const tagSlugs = []
    const catRe = /<category\b([^>]*)>([\s\S]*?)<\/category>/gi
    let c
    while ((c = catRe.exec(b)) !== null) {
      const domain = /domain=["']([^"']+)["']/.exec(c[1])?.[1]
      const label = stripCdata(c[2])
      const slug = /nicename=["']([^"']+)["']/.exec(c[1])?.[1] ?? label
      if (domain === 'category') {
        categories.push(label)
        categorySlugs.push(slug)
      } else if (domain === 'post_tag') {
        tags.push(label)
        tagSlugs.push(slug)
      }
    }

    const meta = {}
    const metaRe = /<wp:postmeta>([\s\S]*?)<\/wp:postmeta>/gi
    let pm
    while ((pm = metaRe.exec(b)) !== null) {
      const key = tag(pm[1], 'wp:meta_key')
      if (key) meta[key] = tag(pm[1], 'wp:meta_value')
    }

    items.push({
      id: tag(b, 'wp:post_id'),
      type: tag(b, 'wp:post_type'),
      status: tag(b, 'wp:status'),
      title: tag(b, 'title'),
      slug: tag(b, 'wp:post_name'),
      link: tag(b, 'link'),
      date: tag(b, 'wp:post_date'),
      creator: tag(b, 'dc:creator'),
      content: tag(b, 'content:encoded'),
      excerpt: tag(b, 'excerpt:encoded'),
      attachmentUrl: tag(b, 'wp:attachment_url'),
      categories,
      tags,
      categorySlugs,
      tagSlugs,
      meta,
    })
  }

  return { site, items }
}

/** Build an `id → attachment URL` map, then a `postId → featured URL` resolver. */
export function resolveFeaturedImages(items) {
  const attachmentUrl = {}
  for (const it of items) {
    if (it.type === 'attachment' && it.attachmentUrl)
      attachmentUrl[it.id] = it.attachmentUrl
  }
  const featured = {}
  for (const it of items) {
    const thumb = it.meta?._thumbnail_id
    if (thumb && attachmentUrl[thumb]) featured[it.id] = attachmentUrl[thumb]
  }
  return featured
}

export default parseWxr

// --- self-test -------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const xml = `<rss><channel>
    <title>Demo</title><description>d</description><link>http://x</link>
    <item>
      <title>Hello</title>
      <link>http://x/hello</link>
      <dc:creator><![CDATA[alice]]></dc:creator>
      <content:encoded><![CDATA[<p>Hi <strong>there</strong></p>]]></content:encoded>
      <excerpt:encoded><![CDATA[a excerpt]]></excerpt:encoded>
      <wp:post_id>10</wp:post_id>
      <wp:post_name>hello</wp:post_name>
      <wp:post_type>post</wp:post_type>
      <wp:status>publish</wp:status>
      <category domain="category" nicename="news">News</category>
      <category domain="post_tag" nicename="hi">Hi</category>
      <wp:postmeta><wp:meta_key>_thumbnail_id</wp:meta_key><wp:meta_value>99</wp:meta_value></wp:postmeta>
    </item>
    <item>
      <title>img</title>
      <wp:post_id>99</wp:post_id>
      <wp:post_type>attachment</wp:post_type>
      <wp:attachment_url>http://x/img.jpg</wp:attachment_url>
    </item>
  </channel></rss>`
  const { site, items } = parseWxr(xml)
  const post = items.find((i) => i.id === '10')
  const featured = resolveFeaturedImages(items)
  const ok =
    site.title === 'Demo' &&
    items.length === 2 &&
    post.title === 'Hello' &&
    post.creator === 'alice' &&
    post.content.includes('<strong>there</strong>') &&
    post.categories.join() === 'News' &&
    post.tags.join() === 'Hi' &&
    post.categorySlugs.join() === 'news' &&
    post.tagSlugs.join() === 'hi' &&
    post.meta._thumbnail_id === '99' &&
    featured['10'] === 'http://x/img.jpg'
  console.log(
    ok ? 'parse-wxr self-test: PASS' : 'FAIL',
    ok ? '' : { site, items, featured },
  )
  if (!ok) process.exit(1)
}
