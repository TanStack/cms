import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getAuthSession } from '@tanstack/cms-api/start'
import type { PublicInstanceInfo } from './instance.server'
import type { CmsSession } from '@tanstack/cms-core'
import type { DbAuthUserSummary } from '@tanstack/cms-core/server'

export type { PublicInstanceInfo }

export interface PrmRootState {
  session: CmsSession
  instance: PublicInstanceInfo
}

const UpdateSettingsInput = z.object({
  name: z.string().min(1).optional(),
  tagline: z.string().optional(),
  approvalRequired: z.boolean().optional(),
  defaultTheme: z.enum(['light', 'dark', 'system']).optional(),
  aiModel: z.string().optional(),
  searchProvider: z.enum(['exa', 'tavily', 'stub']).optional(),
  host: z.string().optional(),
  port: z.number().int().positive().optional(),
})

async function buildPublicInstanceInfo(): Promise<PublicInstanceInfo> {
  const { ensurePrmInstanceInitialized } = await import('./instance.server')
  const { hasAnyUsers } = await import('./auth.server')
  const { dataDir, settings } = ensurePrmInstanceInitialized()
  const hasUsers = await hasAnyUsers().catch(() => false)
  return {
    name: settings.name,
    tagline: settings.tagline,
    approvalRequired: settings.approvalRequired,
    defaultTheme: settings.defaultTheme,
    aiModel: settings.aiModel,
    searchProvider: settings.searchProvider,
    aiConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
    dataDir,
    hasUsers,
  }
}

export const getPrmRootState = createServerFn({ method: 'GET' }).handler(
  async (): Promise<PrmRootState> => {
    const instance = await buildPublicInstanceInfo()
    const session = await getAuthSession()
    return { session, instance }
  },
)

export const getInstanceSettings = createServerFn({ method: 'GET' }).handler(
  async (): Promise<PublicInstanceInfo> => buildPublicInstanceInfo(),
)

export const saveInstanceSettings = createServerFn({ method: 'POST' })
  .validator((input: unknown) => UpdateSettingsInput.parse(input))
  .handler(async ({ data }): Promise<PublicInstanceInfo> => {
    const { updatePrmInstanceSettings } = await import('./instance.server')
    updatePrmInstanceSettings(data)
    return buildPublicInstanceInfo()
  })

export const listPrmUsers = createServerFn({ method: 'GET' }).handler(
  async (): Promise<Array<DbAuthUserSummary>> => {
    const { ensurePrmInstanceInitialized } = await import('./instance.server')
    const { listDbUsers } = await import('./auth.server')
    ensurePrmInstanceInitialized()
    return listDbUsers()
  },
)

const InviteUserInput = z.object({
  email: z.email().max(254),
  name: z.string().trim().min(1).max(100),
  role: z.enum(['owner', 'member', 'viewer']).default('member'),
  password: z.string().min(8).max(200).optional(),
})

export const inviteOrCreatePrmUser = createServerFn({ method: 'POST' })
  .validator((input: unknown) => InviteUserInput.parse(input))
  .handler(async ({ data }) => {
    const { ensurePrmInstanceInitialized } = await import('./instance.server')
    const { createDbUser } = await import('./auth.server')
    ensurePrmInstanceInitialized()
    return createDbUser({
      email: data.email,
      name: data.name,
      role: data.role,
      ...(data.password ? { password: data.password } : {}),
    })
  })

const ToggleUserInput = z.object({
  id: z.string().min(1),
  disabled: z.boolean(),
})

export const togglePrmUserDisabled = createServerFn({ method: 'POST' })
  .validator((input: unknown) => ToggleUserInput.parse(input))
  .handler(async ({ data }): Promise<Array<DbAuthUserSummary>> => {
    const { ensurePrmInstanceInitialized } = await import('./instance.server')
    const { listDbUsers, setDbUserDisabled } = await import('./auth.server')
    ensurePrmInstanceInitialized()
    await setDbUserDisabled(data.id, data.disabled)
    return listDbUsers()
  })
