/**
 * Interactive on-page editing & object-scoped AI assistant for Pages and Posts.
 *
 * Capabilities (when the session has `content.write`):
 * 1. Click any object on the page (Page/Post Title, Author, Excerpt, Featured
 *    Image, Post Body, or any Block on a page) to select it.
 * 2. Edit directly in place:
 *    - Simple text fields (title, heading, subheading, author, caption, CTA)
 *      can be edited directly inline with matching typography.
 *    - Markdown fields (`richText` blocks and `post.body`) open the full
 *      `MarkdownEditor` experience (toolbar, Write/Split/Preview, shortcuts, AI).
 *    - Image fields (`hero`, `image` block, post `hero`) support direct upload
 *      and AI image generation/editing on the page.
 *    - Blocks can be reordered (↑/↓), added (+), or removed (🗑) directly on-page.
 * 3. Ask AI to edit the selected object (via the inline object AI bar OR the
 *    bottom AI bar, which automatically scopes to the selected object) or clear
 *    selection to ask AI to edit the entire page/post.
 */
export { InteractivePageContent } from './on-page/page-content'
export { InteractivePostContent } from './on-page/post-content'
export type { SelectedPageObject, SelectedPostObject } from './on-page/shared'
