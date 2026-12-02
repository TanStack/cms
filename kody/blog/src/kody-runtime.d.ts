// Ambient shim for local `tsc`. At publish Kody rewrites `kody:` imports to real
// runtime proxies and supplies the full generated declaration; this covers only
// what the blog app uses.
declare module 'kody:runtime' {
  export const packageContext:
    | {
        appBasePath?: string
        assetBasePath?: string
        hostedUrl?: string
        clientModuleUrl?: string | null
      }
    | undefined

  // Durable per-package KV the app reads/writes in plaintext (unlike secrets,
  // which the gateway only injects into outbound fetch and never hand to code).
  export function packageStorage(): {
    get: (key: string) => Promise<unknown>
    set: (key: string, value: unknown) => Promise<void>
    delete: (key: string) => Promise<void>
  }

  export const kody: {
    // Verified identity of the current visitor; `role` is their role in the
    // owning org (null for non-members). Throws for anonymous visitors.
    metaGetCurrentUser: (args: Record<string, never>) => Promise<{
      user_id: string
      username: string
      role: string | null
    }>
  }
}
