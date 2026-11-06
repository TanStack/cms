/**
 * React renderers for the blocks in `cms.config.ts`. The config stays data
 * only; `theme.tsx` passes these to `BlocksView`. `hero` uses the built-in
 * renderer.
 */
import { defineRenderers } from '@tanstack/cms-ui-react/site'
import type { BlockRendererProps } from '@tanstack/cms-ui-react/site'

function ServiceCallout({ block, onSelectField }: BlockRendererProps) {
  const headline = typeof block.headline === 'string' ? block.headline : ''
  const phone = typeof block.phone === 'string' ? block.phone : ''
  return (
    <aside className="rounded-lg border border-[var(--cms-border)] p-6">
      <h2
        className="text-xl font-semibold"
        onClick={onSelectField ? () => onSelectField('headline') : undefined}
      >
        {headline}
      </h2>
      {phone ? (
        <a className="mt-2 inline-block font-medium" href={`tel:${phone}`}>
          Call {phone}
        </a>
      ) : null}
    </aside>
  )
}

export const renderers = defineRenderers({
  blocks: { serviceCallout: ServiceCallout },
})
