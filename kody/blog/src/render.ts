import {
  escapeHtml,
  renderBlocks,
  renderMarkdown,
  type Doc,
  type ReadRecord,
} from '@tanstack/cms-core/read'

// The app owns layout + styling + page composition; block/markdown rendering
// comes from @tanstack/cms-core/read (the shared, tree-shakeable renderer).

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function layout(base: string, title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>${escapeHtml(
    title,
  )}</title><style>${CSS}</style></head><body><header class="site"><a href="${base}/" class="brand">jherr&#39;s blog</a><span class="tag">TanStack CMS · on Kody · Neon</span></header><main>${body}</main><footer>Served from Postgres by a Kody Worker — rendered by @tanstack/cms-core/read.</footer></body></html>`
}

export function renderHome(
  base: string,
  page: Doc | null,
  posts: Array<ReadRecord>,
): string {
  const blocks = renderBlocks(page?.blocks)
  const list = `<section class="posts"><h2>Posts</h2><ul>${posts
    .map(
      ({ id, doc }) =>
        `<li><a href="${base}/post/${encodeURIComponent(id)}">${escapeHtml(doc.title)}</a>${
          str(doc.excerpt)
            ? `<span class="excerpt"> — ${escapeHtml(doc.excerpt)}</span>`
            : ''
        }</li>`,
    )
    .join('')}</ul></section>`
  return layout(base, str(page?.title) || 'Blog', blocks + list)
}

export function renderPost(base: string, doc: Doc): string {
  const meta = [
    str(doc.author) ? `by ${escapeHtml(doc.author)}` : '',
    escapeHtml(doc.publishedDate),
  ]
    .filter(Boolean)
    .join(' · ')
  const body = `<article><h1>${escapeHtml(doc.title)}</h1>${
    meta ? `<p class="meta">${meta}</p>` : ''
  }${renderMarkdown(str(doc.body))}<p class="back"><a href="${base}/">← all posts</a></p></article>`
  return layout(base, str(doc.title) || 'Post', body)
}

export function renderNotFound(base: string): string {
  return layout(
    base,
    'Not found',
    `<h1>Not found</h1><p><a href="${base}/">← home</a></p>`,
  )
}

const CSS = `
:root{color-scheme:light dark;--fg:#1a1a1a;--bg:#fff;--muted:#666;--accent:#0b7285;--line:#e5e5e5}
@media(prefers-color-scheme:dark){:root{--fg:#eee;--bg:#14171a;--muted:#9aa;--accent:#3bc9db;--line:#2a2f33}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.65 system-ui,sans-serif;color:var(--fg);background:var(--bg)}
header.site{display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;max-width:46rem;margin:0 auto;padding:1.25rem;border-bottom:1px solid var(--line)}
.brand{font-weight:700;font-size:1.15rem;color:var(--fg);text-decoration:none}
.tag{color:var(--muted);font-size:.8rem}
main{max-width:46rem;margin:0 auto;padding:1.5rem 1.25rem 3rem}
h1{line-height:1.2}
.cms-hero h1{font-size:2.1rem;margin:.2em 0}
.cms-lede{font-size:1.2rem;color:var(--muted)}
a{color:var(--accent)}
blockquote{border-left:3px solid var(--accent);margin:1.5rem 0;padding:.2rem 0 .2rem 1rem;color:var(--muted);font-style:italic}
blockquote cite{display:block;font-style:normal;font-size:.9rem;margin-top:.4rem}
pre{background:rgba(127,127,127,.12);padding:1rem;border-radius:8px;overflow:auto}
.cms-callout{background:rgba(127,127,127,.1);border-radius:8px;padding:.8rem 1rem;margin:1.2rem 0}
.cms-cta a{display:inline-block;margin-top:.5rem}
figure{margin:1.2rem 0}figure img{max-width:100%;border-radius:8px}
.posts{margin-top:2.5rem;border-top:1px solid var(--line);padding-top:1rem}
.posts ul{list-style:none;padding:0}.posts li{padding:.5rem 0;border-bottom:1px solid var(--line)}
.excerpt{color:var(--muted)}.meta{color:var(--muted);font-size:.9rem}
footer{max-width:46rem;margin:0 auto;padding:1.5rem 1.25rem;color:var(--muted);font-size:.85rem;border-top:1px solid var(--line)}
`
