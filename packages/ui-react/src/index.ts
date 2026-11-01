/**
 * `@tanstack/cms-ui-react` — React UI for TanStack CMS.
 *
 * Auth bindings, the admin shell, and shared editors. Public-site components
 * (shells, block rendering, the on-page editor) live in
 * `@tanstack/cms-ui-react/site`. Mount the routes from
 * `@tanstack/cms-ui-react/virtual-routes`; the data layer comes from
 * `@tanstack/cms-api` (server functions in-process, or HTTP via
 * `@tanstack/cms-client`).
 */

export { AdminShell } from './components/admin-shell'
export {
  CommandPalette,
  PaletteSearchContext,
} from './components/command-palette'
export type {
  PaletteAction,
  PaletteDocSearch,
} from './components/command-palette'
export {
  useAdminTheme,
  adminThemeScript,
  ADMIN_THEME_STORAGE_KEY,
} from './lib/admin-theme'
export type {
  AdminThemePreference,
  ResolvedAdminTheme,
  AdminThemeState,
} from './lib/admin-theme'
export { MarkdownEditor } from './components/markdown-editor'
export type {
  MarkdownEditorProps,
  MarkdownEditorMode,
} from './components/markdown-editor'
export { MediaImg } from './lib/media-img'
export { Markdown, isVideoUrl } from './lib/markdown'

// Admin UI strings (override via `defineCms({ admin: { messages } })`).
export { adminRich, adminT, defaultAdminMessages } from './lib/i18n'
export type { AdminMessageId } from './lib/i18n'

// In-page WebMCP server (stable + backwards-compatible `unstable_` alias).
export { WebMcpBadge, WebMcpBadge as unstable_WebMcpBadge } from './lib/webmcp'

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
export {
  InterfaceRenderer,
  InterfaceView,
} from './components/interface-renderer'
export { InterfaceBuilder } from './components/interface-builder'
export { AgentChat } from './components/agent-chat'
export type { AgentChatProps, AgentChatControls } from './components/agent-chat'
