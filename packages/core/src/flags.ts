/**
 * Lightweight, framework-agnostic feature flags for `@tanstack/cms-core`.
 *
 * Replaces the former `@tanstack/flags` package. A flag rule is a tiny policy
 * declaration; `resolveFlags(rules, ctx)` evaluates every rule against a
 * context into a plain `Record<string, boolean>`. The result is pure data —
 * resolve on the server (with the request's `CmsSession`) and send the booleans
 * to the browser, where `createFlagsStore` makes them subscribable.
 *
 * Client-safe: pure rule evaluation, no storage, no Node built-ins.
 */
import { Store } from '@tanstack/store'
import type { CmsUser } from './lib/auth'

export type { Store } from '@tanstack/store'

/** Audiences a flag's `allow` list can name. */
export type FlagAudience = 'admin' | 'signed-in'

/**
 * Context a rule is evaluated against. A `CmsSession` satisfies this directly
 * (`{ user, role }`), which is how the server resolves flags from the request
 * session; a bare `{ user, role }` object works too.
 */
export interface FlagContext {
  user?: Pick<CmsUser, 'id' | 'isAdmin'> | null
  role?: string | null
}

/**
 * A flag policy. Named shortcuts cover the common cases; `{ allow }` combines
 * audiences; a predicate keeps the seam open for app-specific logic (feature
 * cohorts, percentage rollouts, per-user overrides).
 */
export type FlagRule =
  | 'off'
  | 'admin-only'
  | 'signed-in'
  | 'everyone'
  | { allow: ReadonlyArray<FlagAudience> }
  | ((ctx: FlagContext) => boolean)

/** Whether a single rule grants access for `context`. */
export function flagEnabled(rule: FlagRule, context: FlagContext): boolean {
  const signedIn = !!context.user?.id
  const admin =
    signedIn && (context.role === 'admin' || context.user?.isAdmin === true)
  if (typeof rule === 'function') return rule(context)
  if (rule === 'off') return false
  if (rule === 'everyone') return true
  if (rule === 'admin-only') return admin
  if (rule === 'signed-in') return signedIn
  return (
    !!rule &&
    typeof rule === 'object' &&
    Array.isArray(rule.allow) &&
    rule.allow.some((audience) =>
      audience === 'admin' ? admin : audience === 'signed-in' && signedIn,
    )
  )
}

/**
 * Evaluate every rule against `context` into a plain booleans record. Pure and
 * synchronous — resolve on the server from the request `CmsSession`, then ship
 * the result to the client.
 */
export function resolveFlags<Rules extends Record<string, FlagRule>>(
  rules: Rules,
  context: FlagContext,
): { [Key in keyof Rules]: boolean } {
  return Object.fromEntries(
    Object.keys(rules).map((name) => [
      name,
      flagEnabled(rules[name] as FlagRule, context),
    ]),
  ) as { [Key in keyof Rules]: boolean }
}

/** Resolved flags: a plain map of flag name to its evaluated boolean. */
export type ResolvedFlags = Record<string, boolean>

/**
 * A minimal reactive store over a resolved-flags record. Mirrors the
 * `{ subscribe }` contract of `createCmsAuthStore` (Svelte-compatible) so a
 * client can read flags reactively. Backed by `@tanstack/store`; the raw
 * `store` is exposed for selector-based consumers.
 */
export interface FlagsStore<Flags extends ResolvedFlags = ResolvedFlags> {
  /** Svelte-compatible subscription. Calls `run` immediately and on change. */
  subscribe: (run: (flags: Flags) => void) => () => void
  /** Read the current resolved flags synchronously. */
  get: () => Flags
  /** Read a single flag (unknown names read as `false`). */
  enabled: (name: keyof Flags | string) => boolean
  /** Replace the resolved flags and notify subscribers. */
  set: (next: Flags) => void
  /** Underlying `@tanstack/store` for selector-based consumers. */
  readonly store: Store<Flags>
}

/** Create a lightweight subscribable store seeded with resolved flags. */
export function createFlagsStore<Flags extends ResolvedFlags = ResolvedFlags>(
  initial: Flags,
): FlagsStore<Flags> {
  const store = new Store<Flags>(initial)
  return {
    subscribe(run) {
      run(store.state)
      const sub = store.subscribe(() => run(store.state))
      return () => sub.unsubscribe()
    },
    get() {
      return store.state
    },
    enabled(name) {
      return store.state[name as keyof Flags] === true
    },
    set(next) {
      store.setState(() => next)
    },
    store,
  }
}
