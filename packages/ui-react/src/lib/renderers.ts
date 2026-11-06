import type { ComponentType } from 'react'
import type { Block } from '@tanstack/cms-core'

/** Props a block renderer receives. */
export interface BlockRendererProps {
  block: Block
  /** Set when the block is editable in place: call it with the clicked field's name. */
  onSelectField?: (fieldName: string) => void
}

/**
 * The React renderers an app binds to its data model. The model
 * (`cms.definition.ts`, `blockTypes`) stays framework-free; this module holds
 * the components.
 */
export interface CmsRenderers {
  /**
   * Block renderers keyed by block `_type`. They win over the built-in
   * renderers (`hero`, `richText`, `image`, `cta`, `callout`, `code`,
   * `columns`, `embed`); a type with no renderer gets the generic field view.
   */
  blocks?: { readonly [type: string]: ComponentType<BlockRendererProps> }
}

const RENDERER_KEYS = new Set(['blocks'])

function checkRenderers(renderers: unknown, where: string): CmsRenderers {
  if (
    typeof renderers !== 'object' ||
    renderers === null ||
    Array.isArray(renderers)
  ) {
    throw new TypeError(`${where}: renderers must be an object.`)
  }
  for (const key of Object.keys(renderers)) {
    if (!RENDERER_KEYS.has(key)) {
      throw new TypeError(
        `${where}: unknown key \`${key}\`. Renderers take: ${[...RENDERER_KEYS].join(', ')}.`,
      )
    }
  }
  const { blocks } = renderers as CmsRenderers
  if (blocks !== undefined) {
    if (typeof blocks !== 'object' || blocks === null) {
      throw new TypeError(
        `${where}: \`blocks\` maps block types to components.`,
      )
    }
    for (const [type, component] of Object.entries(blocks)) {
      if (typeof component !== 'function' && typeof component !== 'object') {
        throw new TypeError(
          `${where}: \`blocks.${type}\` must be a React component.`,
        )
      }
    }
  }
  return renderers as CmsRenderers
}

/**
 * Declare the app's renderers. Export the result as `renderers` from a
 * module (e.g. `src/cms.renderers.tsx`) and pass its path to
 * `createRoutes(definition, { renderers })` so the CMS's own routes use it.
 * In your own routes, pass it to `BlocksView` as the `renderers` prop.
 *
 * @example
 * ```tsx
 * // src/cms.renderers.tsx
 * import { defineRenderers } from '@tanstack/cms-ui-react'
 *
 * export const renderers = defineRenderers({
 *   blocks: { quote: ({ block }) => <blockquote>{String(block.text)}</blockquote> },
 * })
 * ```
 */
export function defineRenderers(renderers: CmsRenderers): CmsRenderers {
  return checkRenderers(renderers, 'defineRenderers')
}

const NONE: CmsRenderers = Object.freeze({})
let bound: CmsRenderers = NONE

/**
 * Bind the renderers module `createRoutes(definition, { renderers })` names.
 * `tanstackCms()` calls this from the CMS routes; apps don't.
 */
export function bindRenderers(renderers: unknown): void {
  bound = checkRenderers(renderers, 'createRoutes renderers module')
}

/** The renderers bound for the CMS routes, or none. */
export function boundRenderers(): CmsRenderers {
  return bound
}
