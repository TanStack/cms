/**
 * Feature-detection for the OPTIONAL storage capabilities — the db-auth-
 * specific method groups (`AuthUserOps`, `ApiKeyOps`, `UserRoleOps`) that are
 * only meaningful when the matching feature (`createDbAuth`, API keys,
 * `auth.roleMapping`) is configured.
 *
 * A capability's methods are optional on `StorageOps`, so the server code
 * paths that need one call `requireStorageCapability(storage, '<name>')` at
 * their entry. It returns the storage narrowed so every method of that
 * capability is present, or throws a clear `STORAGE_CAPABILITY_MISSING`
 * `CmsError` naming the capability and the missing method(s). Built-in
 * adapters implement every capability, so configured setups never see this.
 *
 * Client-safe (no server-only imports).
 */
import { CmsError } from '../errors'
import type {
  ApiKeyOps,
  AuthUserOps,
  StorageOps,
  UserRoleOps,
} from './types'

/** Required-everywhere variant of an optional capability interface. */
type Required<T> = { [K in keyof T]-?: NonNullable<T[K]> }

interface CapabilitySpec {
  authUsers: {
    label: string
    methods: ReadonlyArray<keyof AuthUserOps>
    narrowed: Required<AuthUserOps>
  }
  apiKeys: {
    label: string
    methods: ReadonlyArray<keyof ApiKeyOps>
    narrowed: Required<ApiKeyOps>
  }
  userRoles: {
    label: string
    methods: ReadonlyArray<keyof UserRoleOps>
    narrowed: Required<UserRoleOps>
  }
}

export type StorageCapability = keyof CapabilitySpec

const CAPABILITIES: {
  [K in StorageCapability]: {
    label: string
    methods: ReadonlyArray<CapabilitySpec[K]['methods'][number]>
  }
} = {
  authUsers: {
    label: 'DB-driven auth users (createDbAuth)',
    methods: [
      'getAuthUserById',
      'getAuthUserByEmail',
      'getAuthUserByInviteTokenHash',
      'listAuthUsers',
      'putAuthUser',
    ],
  },
  apiKeys: {
    label: 'API keys',
    methods: ['getApiKeyByHash', 'listApiKeys', 'putApiKey'],
  },
  userRoles: {
    label: 'user→role mappings (auth.roleMapping)',
    methods: [
      'listUserRoleMappings',
      'getUserRoleMappingByUserId',
      'getUserRoleMappingByEmail',
      'putUserRoleMapping',
      'deleteUserRoleMapping',
    ],
  },
}

/**
 * Narrow `storage` to the requested optional capability, or throw a clear
 * `STORAGE_CAPABILITY_MISSING` `CmsError` when the adapter lacks it. Call at
 * the entry of a server code path gated on an optional feature.
 */
export function requireStorageCapability<
  S extends StorageOps,
  C extends StorageCapability,
>(storage: S, capability: C): S & CapabilitySpec[C]['narrowed'] {
  const spec = CAPABILITIES[capability]
  const missing = spec.methods.filter(
    (method) => typeof (storage as Record<string, unknown>)[method] !==
      'function',
  )
  if (missing.length > 0) {
    throw new CmsError(
      `This storage adapter does not provide the "${spec.label}" capability ` +
        `(missing: ${missing.join(', ')}). Use a storage adapter that ` +
        `implements it, or disable the feature that requires it.`,
      'STORAGE_CAPABILITY_MISSING',
    )
  }
  return storage as S & CapabilitySpec[C]['narrowed']
}
