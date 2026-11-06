/**
 * `@tanstack/cms-ui-react/site` — building blocks for a public site: the site
 * and docs shells, block rendering, and the on-page editor. The built-in
 * public routes (`createRoutes(definition, { public: true })`) are a
 * starter site made from these; your own routes can use them too.
 */
export { BlockView, BlocksView } from './components/blocks-view'
export type { BlockViewProps, BlocksViewProps } from './components/blocks-view'
export { defineRenderers } from './lib/renderers'
export type {
  BlockRendererProps,
  CmsRenderers,
  FieldTypeRenderers,
} from './lib/renderers'
export { SiteShell } from './components/site-shell'
export type { NavItem } from './components/site-shell'
export { DocsLayout } from './components/docs-nav'
export type { DocPage } from './components/docs-nav'

// On-page visual/AI editor (stable + backwards-compatible `unstable_` aliases).
export {
  InteractiveDocument,
  InteractiveDocument as unstable_InteractiveDocument,
  InteractivePageContent,
  InteractivePageContent as unstable_InteractivePageContent,
  InteractivePostContent,
  InteractivePostContent as unstable_InteractivePostContent,
} from './components/on-page-editor'
export type {
  InteractiveDocumentProps,
  SelectedPageObject,
  SelectedPageObject as unstable_SelectedPageObject,
  SelectedPostObject,
  SelectedPostObject as unstable_SelectedPostObject,
} from './components/on-page-editor'
