---
'@tanstack/cms-ui-react': patch
---

Fix the production server returning 500 on every server-rendered page with "Invalid hook call" (`Cannot read properties of null (reading 'useRef')`) in apps installed with pnpm.

`@tanstack/react-store`, which the admin's auth hooks and `@tanstack/react-form` use, imports the CommonJS `use-sync-external-store` shim. A production SSR build resolves bare imports from the app root. Under pnpm the app can't resolve react-store, so Vite inlined it with the shim, and the shim's `require('react')` loaded a second React at runtime beside the one Nitro bundles. In SSR, `tanstackCms()` now serves the shim's entry points as ESM on React's built-in `useSyncExternalStore`, so they share the app's React.

Apps that worked around this with `ssr: { external: ['@tanstack/react-store'] }` and a direct `@tanstack/react-store` dependency can drop both. An app needs the `tanstackCms()` plugin to get the fix.
