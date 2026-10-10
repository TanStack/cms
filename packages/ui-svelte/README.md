# `@tanstack/cms-ui-svelte`

> **Experimental.** This package stays on 0.x and is not covered by the TanStack CMS 1.0 semver guarantee: any release may change or remove its exports. The supported 1.0 stack is TanStack Start with `@tanstack/cms-ui-react`; Svelte apps can rely on the framework-neutral `@tanstack/cms-core`, `@tanstack/cms-api` HTTP API, and `@tanstack/cms-client`. See the [versioning policy](../../docs/deployment/upgrading.md#versioning-policy).

Svelte 5 view layer for TanStack CMS — reactive `$store`-compatible auth bindings, Svelte `use:` actions and SSR HTML renderers for blocks, Markdown, responsive media, layout shells, and WebMCP.

## Exports

- **Blocks & Markdown**: `BlocksView`, `BlockView`, `blocksView` (Svelte action), `renderBlocksToHtml`, `renderBlockToHtml`, `renderMarkdownToHtml`
- **Media**: `MediaImg`, `mediaImg` (Svelte action), `mediaImgAttrs`, `mediaSrcSet`
- **Layout Shells**: `SiteShell`, `DocsLayout`, `buildDocsSidebarTree`
- **Auth**: `createCmsAuthStore`, `setCmsAuthContext`, `getCmsAuthContext`, `useCmsAuth`, `useCan`, `useCmsAi`, `createMockAuth`, `DEFAULT_MOCK_PERSONAS`
- **WebMCP**: `webMcpBadge` (Svelte action), `startWebMcpServer`
- **Vite**: `tanstackCms` from `@tanstack/cms-ui-svelte/vite`
- **Styles**: `@tanstack/cms-ui-svelte/styles.css`
