/**
 * Client-side Mermaid rendering for ```mermaid fences (the Choosing-a-Starter
 * flowchart, architecture diagrams, …). Mermaid needs the DOM, so it is
 * dynamically imported inside an effect — it never enters the SSR bundle, and
 * the raw diagram source is shown until the SVG is ready (which keeps the
 * first client render identical to SSR, so there's no hydration mismatch).
 *
 * A render failure falls back to the same framed source block the rest of the
 * previewer uses, so a malformed diagram degrades to readable text rather than
 * a broken page.
 */
import { useEffect, useRef, useState } from 'react'

let mermaidReady: Promise<typeof import('mermaid').default> | undefined

function getMermaid() {
  mermaidReady ||= import('mermaid').then((m) => {
    m.default.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'neutral',
      fontFamily: "'Inter', ui-sans-serif, system-ui, sans-serif",
    })
    return m.default
  })
  return mermaidReady
}

// A DOM-id-safe unique token per diagram instance (mermaid needs a valid id).
let seq = 0

export function Mermaid({ chart }: { chart: string }) {
  const [svg, setSvg] = useState('')
  const [failed, setFailed] = useState(false)
  const idRef = useRef(`mermaid-${(seq += 1)}`)

  useEffect(() => {
    let alive = true
    setFailed(false)
    getMermaid()
      .then((mermaid) => mermaid.render(idRef.current, chart))
      .then(({ svg }) => {
        if (alive) setSvg(svg)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [chart])

  if (svg) {
    return (
      <div
        className="not-prose my-6 flex justify-center overflow-x-auto"
        // Sanitized by mermaid (securityLevel: 'strict').
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    )
  }

  // SSR + pre-render + failure: the raw source, framed like any code block.
  return (
    <pre aria-busy={!failed} className="styled-mermaid-source">
      <code>{chart}</code>
    </pre>
  )
}
