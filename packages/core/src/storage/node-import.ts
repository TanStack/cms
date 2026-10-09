/**
 * Import a Node built-in at runtime without letting bundlers see the
 * specifier. Storage/media adapters are constructed in `cms.config.ts`, which
 * is also imported by the browser bundle; deferring the import keeps
 * `node:*` modules out of client builds entirely.
 */
export function nodeImport<T>(specifier: string): Promise<T> {
  return import(/* @vite-ignore */ specifier) as Promise<T>
}
