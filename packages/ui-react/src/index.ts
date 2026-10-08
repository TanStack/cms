/**
 * `@tanstack/cms-ui-react` — React UI for TanStack CMS.
 *
 * Shared components, auth bindings, and the admin/public route set. Mount
 * the routes from `@tanstack/cms-ui-react/virtual-routes`; the data layer
 * comes from `@tanstack/cms-api` (server functions in-process, or HTTP via
 * `@tanstack/cms-client`).
 */

// Route composition helper (also available at `@tanstack/cms-ui-react/virtual-routes`).
export { cmsVirtualRoutes } from './virtual-routes'
export type { CmsVirtualRoutesOptions } from './virtual-routes'

// Shared UI & layout shells.
export { BlockView, BlocksView } from './components/blocks-view'
export type { BlockViewProps, BlocksViewProps } from './components/blocks-view'
export { SiteShell } from './components/site-shell'
export type { NavItem } from './components/site-shell'
export { AdminShell } from './components/admin-shell'
export { DocsLayout } from './components/docs-nav'
export type { DocPage } from './components/docs-nav'
export { MarkdownEditor } from './components/markdown-editor'
export type {
  MarkdownEditorProps,
  MarkdownEditorMode,
} from './components/markdown-editor'
export {
  InteractivePageContent,
  InteractivePostContent,
} from './components/on-page-editor'
export type {
  SelectedPageObject,
  SelectedPostObject,
} from './components/on-page-editor'
export { MediaImg } from './lib/media-img'
export { WebMcpBadge } from './lib/webmcp'

// React bindings for authorization (context, hooks, mock auth switcher).
// The framework-agnostic contract is re-exported from `@tanstack/cms-core`.
export {
  CmsAuthProvider,
  useCmsAuth,
  useCmsAi,
  AuthHeaderSlot,
  createMockAuth,
  normalizeSession,
  DEFAULT_MOCK_PERSONAS,
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
} from './lib/auth'
export type {
  CmsUser,
  CmsSession,
  CmsAiCapabilities,
  CmsAuthConfig,
  MockRoleKey,
  MockPersona,
  CreateMockAuthOptions,
} from './lib/auth'
