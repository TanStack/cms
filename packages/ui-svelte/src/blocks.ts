/**
 * Block and Markdown renderers + Svelte `use:blocksView` action (`@tanstack/cms-ui-svelte`).
 *
 * Works both for SSR/template rendering (`{@html BlocksView({ blocks })}`) and
 * interactive DOM mounting (`<div use:blocksView={{ blocks, onSelectField }} />`).
 */
import {
  renderBlockToHtml,
  renderBlocksToHtml,
  renderMarkdownToHtml,
} from '@tanstack/cms-core'
import type { Block } from '@tanstack/cms-core'

export { renderBlockToHtml, renderBlocksToHtml, renderMarkdownToHtml }

export interface BlockViewProps {
  block: Block
  blockIndex?: number
}

export interface BlocksViewProps {
  blocks: ReadonlyArray<Block>
  className?: string
}

export interface SelectedBlockField {
  blockIndex?: number
  field: string
}

export interface BlocksViewActionOptions {
  blocks: ReadonlyArray<Block>
  className?: string
  onSelectField?: (selected: SelectedBlockField) => void
}

/**
 * Render a single `Block` to an HTML string (use with `{@html BlockView({ block })}`).
 */
export function BlockView({ block, blockIndex }: BlockViewProps): string {
  return renderBlockToHtml(block, { blockIndex })
}

/**
 * Render an ordered list of CMS `Block`s to an HTML string
 * (use with `{@html BlocksView({ blocks })}`).
 */
export function BlocksView({ blocks, className }: BlocksViewProps): string {
  return renderBlocksToHtml(blocks, { className })
}

/**
 * Svelte action (`<div use:blocksView={{ blocks, onSelectField }} />` or
 * `<div use:blocksView={blocks} />`) that renders CMS blocks into `node`
 * and delegates click selection for on-page editing (`data-cms-field` / `data-cms-block-index`).
 */
export function blocksView(
  node: HTMLElement,
  initial: ReadonlyArray<Block> | BlocksViewActionOptions,
): {
  update: (next: ReadonlyArray<Block> | BlocksViewActionOptions) => void
  destroy: () => void
} {
  const normalize = (
    input: ReadonlyArray<Block> | BlocksViewActionOptions,
  ): BlocksViewActionOptions =>
    Array.isArray(input)
      ? { blocks: input }
      : (input as BlocksViewActionOptions)

  let current = normalize(initial)

  const render = () => {
    node.innerHTML = renderBlocksToHtml(current.blocks, {
      className: current.className,
      interactive: Boolean(current.onSelectField),
    })
  }

  const handleClick = (event: MouseEvent) => {
    if (!current.onSelectField) return
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-cms-field]',
    )
    if (!target || !node.contains(target)) return
    const field = target.dataset.cmsField
    if (!field) return
    const rawIdx = target.dataset.cmsBlockIndex
    const blockIndex = rawIdx !== undefined ? Number(rawIdx) : undefined
    event.preventDefault()
    event.stopPropagation()
    current.onSelectField({
      field,
      ...(blockIndex !== undefined && !Number.isNaN(blockIndex)
        ? { blockIndex }
        : {}),
    })
  }

  render()
  node.addEventListener('click', handleClick)

  return {
    update(next) {
      current = normalize(next)
      render()
    },
    destroy() {
      node.removeEventListener('click', handleClick)
    },
  }
}
