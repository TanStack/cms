/**
 * The previewer's Markdown renderer. The CMS package's `<Markdown>` is fixed
 * to react-markdown + remark-gfm with no way to add rehype plugins, so the
 * previewer renders its own with `rehype-highlight` wired in — giving code
 * fences real token colours (GitHub-light, the same palette tanstack.com uses
 * in light mode). The `.hljs` classes it emits are themed by app.css.
 *
 * ```mermaid fences are pulled out of the normal <pre> path and rendered as
 * diagrams (client-side, see ./mermaid). Everything else — links already
 * rewritten to `/docs/<slug>` upstream (lib/links.ts), images pointing at the
 * un-served source tree — renders as before.
 */
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { isValidElement } from 'react'
import type { Components } from 'react-markdown'
import type { ReactNode } from 'react'
import { Mermaid } from './mermaid'

/** Flatten a react-markdown code child back to its raw source text. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) {
    return textOf((node.props as { children?: ReactNode }).children)
  }
  return ''
}

const components: Components = {
  // react-markdown renders a fenced block as <pre><code class="language-x">.
  // Intercept the <pre> so a mermaid fence becomes a diagram instead of text;
  // all other blocks fall through to the app.css-styled <pre>.
  pre({ children, ...props }) {
    const child = Array.isArray(children) ? children[0] : children
    const className = isValidElement(child)
      ? ((child.props as { className?: string }).className ?? '')
      : ''
    if (/\blanguage-mermaid\b/.test(className)) {
      const source = textOf(
        (child as { props: { children?: ReactNode } }).props.children,
      ).replace(/\n$/, '')
      return <Mermaid chart={source} />
    }
    return <pre {...props}>{children}</pre>
  },
}

export function DocsMarkdown({ children }: { children: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
      components={components}
    >
      {children}
    </ReactMarkdown>
  )
}
