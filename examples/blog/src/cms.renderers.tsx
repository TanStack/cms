/**
 * React renderers for this app's blocks. `vite.config.ts` names this module
 * with `createRoutes(definition, { renderers: '../cms.renderers.tsx' })`, so
 * the CMS's own routes render blocks with it while `cms.config.ts` and
 * `cms.definition.ts` stay free of React. Types without a renderer here use
 * the built-in renderers.
 */
import { defineRenderers } from '@tanstack/cms-ui-react/site'
import type { BlockRendererProps } from '@tanstack/cms-ui-react/site'

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function Quote({ block, onSelectField }: BlockRendererProps) {
  const select = (field: string) =>
    onSelectField ? () => onSelectField(field) : undefined
  return (
    <figure
      className="mx-auto max-w-2xl border-l-4 border-[var(--cms-accent)] px-6 py-2"
      data-block="quote"
    >
      <blockquote className="text-xl italic" onClick={select('text')}>
        {str(block.text)}
      </blockquote>
      {str(block.attribution) ? (
        <figcaption
          className="mt-2 text-sm text-[var(--cms-muted)]"
          onClick={select('attribution')}
        >
          — {str(block.attribution)}
        </figcaption>
      ) : null}
    </figure>
  )
}

export const renderers = defineRenderers({ blocks: { quote: Quote } })
