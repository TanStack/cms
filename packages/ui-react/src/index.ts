/**
 * `@tanstack/cms-ui-react` — React UI for TanStack CMS.
 *
 * Shared components, auth bindings, and the admin/public route set. Mount
 * the routes from `@tanstack/cms-ui-react/virtual-routes`; the data layer
 * comes from `@tanstack/cms-api` (server functions in-process, or HTTP via
 * `@tanstack/cms-client`).
 */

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
export { MediaImg } from './lib/media-img'

// Admin UI strings (override via `defineCms({ admin: { messages } })`).
export { adminT, defaultAdminMessages } from './lib/i18n'
export type { AdminMessageId } from './lib/i18n'

// On-page visual/AI editor and in-page WebMCP server (stable + backwards-compatible `unstable_` aliases).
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
export {
  WebMcpBadge,
  WebMcpBadge as unstable_WebMcpBadge,
} from './lib/webmcp'

// React bindings for authorization (context, hooks, mock auth switcher).
// The framework-agnostic contract is re-exported from `@tanstack/cms-core`.
export {
  CmsAuthProvider,
  useCmsAuth,
  useCmsAi,
  useCan,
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
  Permission,
  MockRoleKey,
  MockPersona,
  CreateMockAuthOptions,
} from './lib/auth'
