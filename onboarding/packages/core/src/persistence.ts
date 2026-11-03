import type { PersistSnapshot, PersistenceAdapter } from './types'

function storageAdapter(
  storage: Storage | undefined,
  prefix = 'tanstack-onboarding:',
): PersistenceAdapter {
  return {
    load(flowId) {
      if (!storage) return null
      try {
        const raw = storage.getItem(prefix + flowId)
        if (!raw) return null
        return JSON.parse(raw) as PersistSnapshot
      } catch {
        return null
      }
    },
    save(snapshot) {
      if (!storage) return
      try {
        storage.setItem(prefix + snapshot.flowId, JSON.stringify(snapshot))
      } catch {
        /* quota / private mode */
      }
    },
    clear(flowId) {
      if (!storage) return
      try {
        storage.removeItem(prefix + flowId)
      } catch {
        /* ignore */
      }
    },
  }
}

export function createMemoryPersistence(): PersistenceAdapter {
  const map = new Map<string, PersistSnapshot>()
  return {
    load: (flowId) => map.get(flowId) ?? null,
    save: (snapshot) => {
      map.set(snapshot.flowId, snapshot)
    },
    clear: (flowId) => {
      map.delete(flowId)
    },
  }
}

export function createSessionPersistence(prefix?: string): PersistenceAdapter {
  const storage =
    typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis
      ? globalThis.sessionStorage
      : undefined
  return storageAdapter(storage, prefix)
}

export function createLocalPersistence(prefix?: string): PersistenceAdapter {
  const storage =
    typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : undefined
  return storageAdapter(storage, prefix)
}

export function resolvePersistence(
  kind: 'session' | 'local' | 'none' | undefined,
): PersistenceAdapter | null {
  if (!kind || kind === 'none') return null
  if (kind === 'session') return createSessionPersistence()
  if (kind === 'local') return createLocalPersistence()
  return null
}
