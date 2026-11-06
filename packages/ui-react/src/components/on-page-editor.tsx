/**
 * Interactive on-page editing & object-scoped AI assistant for Pages and Posts.
 *
 * Capabilities (when the session has `content.write`):
 * 1. Click any object on the page (title, byline, summary, featured image,
 *    body, or any block on a page) to select it.
 * 2. Edit directly in place:
 *    - Simple text fields (title, heading, subheading, byline, caption, CTA)
 *      can be edited directly inline with matching typography.
 *    - Markdown fields (`richText` blocks, a document's summary and body) open
 *      the full `MarkdownEditor` (toolbar, Write/Split/Preview, shortcuts, AI).
 *    - Image fields (`hero`/`image` blocks, a document's featured image)
 *      support direct upload and AI image generation/editing on the page.
 *    - Blocks can be reordered (↑/↓), added (+), or removed (🗑) directly on-page.
 * 3. Ask AI to edit the selected object (via the inline object AI bar OR the
 *    bottom AI bar, which automatically scopes to the selected object) or clear
 *    selection to ask AI to edit the entire page/post.
 */
import { getBlocksField, getCmsConfig } from '@tanstack/cms-core'
import { InteractivePageContent } from './on-page/page-content'
import { InteractivePostContent } from './on-page/post-content'
import type { Doc } from '@tanstack/cms-core'
import type { CmsRenderers } from '../lib/renderers'

export { InteractivePageContent, InteractivePostContent }
export type { SelectedPageObject, SelectedPostObject } from './on-page/shared'

export interface InteractiveDocumentProps {
  id: string
  doc: Doc
  collection: string
  /** Block renderers for block-based documents (see `BlocksView`). */
  renderers?: CmsRenderers
}

/**
 * Collection-agnostic on-page interactive editor.
 * Automatically dispatches to the block-based page editor when the collection
 * defines a `blocks` field (`getBlocksField(collection)`), or the field-level
 * document editor otherwise. Automatically disables inline editing for
 * read-only collections (e.g. `markdownStorage`).
 */
export function InteractiveDocument({
  id,
  doc,
  collection,
  renderers,
}: InteractiveDocumentProps) {
  let hasBlocks = false
  try {
    const col = getCmsConfig().collections[collection]
    hasBlocks = Boolean(col && getBlocksField(col))
  } catch {
    hasBlocks = Array.isArray(doc.blocks)
  }

  if (hasBlocks) {
    return (
      <InteractivePageContent
        id={id}
        doc={doc}
        collection={collection}
        renderers={renderers}
      />
    )
  }
  return <InteractivePostContent id={id} doc={doc} collection={collection} />
}
