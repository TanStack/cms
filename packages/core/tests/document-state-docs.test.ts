/**
 * The docs show generated and copied code: the default strategy's chart, and
 * the XState parallel-approval example the acceptance suite runs. These fail
 * when the source moves on without the docs.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { reviewStrategy, stateGraphToMermaid } from '../src/index'
import { legalReview } from './document-state/legal-review.xstate'

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8')

const mermaid = (chart: string) => '```mermaid\n' + chart + '\n```'

describe('document state docs', () => {
  it("review-queue.md charts the default strategy's graph", () => {
    const chart = stateGraphToMermaid(
      reviewStrategy().describe?.() ?? { nodes: [], edges: [] },
    )
    expect(read('../../../docs/agents/review-queue.md')).toContain(
      mermaid(chart),
    )
  })

  it('custom-strategies.md shows the example the acceptance suite runs, and its chart', () => {
    const page = read('../../../docs/agents/custom-strategies.md')
    const source = read('./document-state/legal-review.xstate.ts')
    expect(page).toContain('```ts validate=type\n' + source + '```')
    const chart = stateGraphToMermaid(
      legalReview.describe?.() ?? { nodes: [], edges: [] },
    )
    expect(page).toContain(mermaid(chart))
  })
})
