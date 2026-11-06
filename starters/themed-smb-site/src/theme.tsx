/**
 * Public themed rendering for #4 (`themed-smb-site`).
 *
 * Exercises Seam S6: public themed rendering uses `@tanstack/cms-ui-react/site`
 * (`SiteShell`, `BlocksView`) and shared data hooks, without importing any
 * bespoke app-shell or runtime-generated view components.
 */
import { BlocksView, SiteShell } from '@tanstack/cms-ui-react/site'
import type { Block } from '@tanstack/cms-core'
import { renderers } from './cms.renderers'

export function SmbBrochurePage({
  title,
  blocks,
}: {
  title: string
  blocks: Array<Block>
}) {
  return (
    <SiteShell
      nav={[
        { id: 'home', label: 'Home' },
        { id: 'services', label: 'Services' },
        { id: 'contact', label: 'Contact' },
      ]}
    >
      <article className="mx-auto max-w-3xl py-8">
        <h1 className="text-3xl font-bold">{title}</h1>
        <BlocksView blocks={blocks} renderers={renderers} />
      </article>
    </SiteShell>
  )
}
