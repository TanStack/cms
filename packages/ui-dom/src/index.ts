/**
 * `@tanstack/cms-ui-dom` — framework-agnostic DOM / HTML-string view layer for
 * TanStack CMS.
 *
 * SSR HTML-string renderers for CMS blocks, markdown, responsive media, and
 * public/docs shells, plus Svelte-friendly `$store`-compatible auth bindings,
 * `use:` actions, and WebMCP — usable from Svelte, vanilla DOM, or any
 * framework that can mount an HTML string or run an action. (Prebuilt
 * `.svelte` components are intentionally out of scope here.)
 */

export {
  BlockView,
  BlocksView,
  blocksView,
  renderBlockToHtml,
  renderBlocksToHtml,
  renderMarkdownToHtml,
} from './blocks'
export type {
  BlockViewProps,
  BlocksViewActionOptions,
  BlocksViewProps,
  SelectedBlockField,
} from './blocks'

export {
  MediaImg,
  isCmsMediaUrl,
  mediaImg,
  mediaImgAttrs,
  mediaSrcSet,
  withMediaParams,
} from './media'
export type { MediaImgAttributes, MediaImgOptions } from './media'

export { DocsLayout, SiteShell, buildDocsSidebarTree } from './shell'
export type {
  DocPage,
  DocsLayoutOptions,
  DocsSidebarGroup,
  NavItem,
  SiteShellOptions,
} from './shell'

export {
  startWebMcpServer,
  webMcpBadge,
  webMcpBadge as unstable_WebMcpBadge,
} from './webmcp'
export type { WebMcpBadgeOptions, WebMcpServerHandle } from './webmcp'

export {
  DEFAULT_MOCK_PERSONAS,
  DEFAULT_UNCONFIGURED_SESSION,
  UNAUTHENTICATED_SESSION,
  canWithSession,
  createCmsAuthStore,
  createMockAuth,
  getCmsAuthContext,
  normalizeSession,
  setCmsAuthContext,
  useCan,
  useCmsAi,
  useCmsAuth,
} from './auth'
export type {
  CmsAiCapabilities,
  CmsAuthConfig,
  CmsAuthStore,
  CmsSession,
  CmsSessionInput,
  CmsUser,
  CollectionAction,
  CreateMockAuthOptions,
  MockAuthController,
  MockPersona,
  MockRoleKey,
  Permission,
  ReadableStore,
} from './auth'
