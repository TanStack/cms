import { createContext, useContext } from 'react'
import type { PublicInstanceInfo } from './instance.server'

const DEFAULT_INSTANCE: PublicInstanceInfo = {
  name: 'My PRM',
  tagline:
    'Recall people by what they do — for you, your team, or your family.',
  approvalRequired: false,
  defaultTheme: 'system',
  aiModel: 'claude-sonnet-4-6',
  searchProvider: 'exa',
  aiConfigured: false,
  dataDir: '.data',
  hasUsers: true,
}

export const PrmInstanceContext =
  createContext<PublicInstanceInfo>(DEFAULT_INSTANCE)

export function usePrmInstance(): PublicInstanceInfo {
  return useContext(PrmInstanceContext)
}
