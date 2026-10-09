# `@tanstack/cms-ui-svelte`

Svelte 5 view layer for TanStack CMS — reactive `$store`-compatible auth bindings, Svelte `use:` actions and SSR HTML renderers for blocks, Markdown, responsive media, layout shells, and WebMCP.

## Exports

- **Blocks & Markdown**: `BlocksView`, `BlockView`, `blocksView` (Svelte action), `renderBlocksToHtml`, `renderBlockToHtml`, `renderMarkdownToHtml`
- **Media**: `MediaImg`, `mediaImg` (Svelte action), `mediaImgAttrs`, `mediaSrcSet`
- **Layout Shells**: `SiteShell`, `DocsLayout`, `buildDocsSidebarTree`
- **Auth**: `createCmsAuthStore`, `setCmsAuthContext`, `getCmsAuthContext`, `useCmsAuth`, `useCan`, `useCmsAi`, `createMockAuth`, `DEFAULT_MOCK_PERSONAS`
- **WebMCP**: `webMcpBadge` (Svelte action), `startWebMcpServer`
- **Vite**: `tanstackCms` from `@tanstack/cms-ui-svelte/vite`
- **Styles**: `@tanstack/cms-ui-svelte/styles.css`
