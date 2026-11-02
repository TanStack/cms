/**
 * Optional completion-flag helpers.
 *
 * Jack still owns the package-vs-app decision; these helpers are a thin
 * convention apps can opt into (or ignore in favor of their own storage /
 * events via `onComplete`).
 */

export type CompletionFlagStore = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

const DEFAULT_PREFIX = 'tanstack-onboarding:complete:'

function browserStore(
  which: 'local' | 'session',
): CompletionFlagStore | undefined {
  if (typeof globalThis === 'undefined') return undefined
  const key = which === 'local' ? 'localStorage' : 'sessionStorage'
  if (!(key in globalThis)) return undefined
  return globalThis[key as 'localStorage'] as CompletionFlagStore
}

function resolveStore(
  store?: CompletionFlagStore | 'local' | 'session',
): CompletionFlagStore | undefined {
  if (store == null) return browserStore('local')
  if (store === 'local' || store === 'session') return browserStore(store)
  return store
}

export function completionFlagKey(
  flowId: string,
  prefix = DEFAULT_PREFIX,
): string {
  return prefix + flowId
}

export function readCompletionFlag(
  flowId: string,
  options?: {
    store?: CompletionFlagStore | 'local' | 'session'
    prefix?: string
  },
): boolean {
  const storage = resolveStore(options?.store)
  if (!storage) return false
  return storage.getItem(completionFlagKey(flowId, options?.prefix)) === '1'
}

export function writeCompletionFlag(
  flowId: string,
  options?: {
    store?: CompletionFlagStore | 'local' | 'session'
    prefix?: string
    complete?: boolean
  },
): void {
  const storage = resolveStore(options?.store)
  if (!storage) return
  const key = completionFlagKey(flowId, options?.prefix)
  if (options?.complete === false) storage.removeItem(key)
  else storage.setItem(key, '1')
}

export function clearCompletionFlag(
  flowId: string,
  options?: {
    store?: CompletionFlagStore | 'local' | 'session'
    prefix?: string
  },
): void {
  writeCompletionFlag(flowId, { ...options, complete: false })
}

/**
 * Build an `onComplete` handler that records a completion flag, then optionally
 * chains the app's own callback.
 */
export function withCompletionFlag(
  flowId: string,
  options?: {
    store?: CompletionFlagStore | 'local' | 'session'
    prefix?: string
    onComplete?: (values: Record<string, unknown>) => void | Promise<void>
  },
): (values: Record<string, unknown>) => Promise<void> {
  return async (values) => {
    writeCompletionFlag(flowId, options)
    await options?.onComplete?.(values)
  }
}
