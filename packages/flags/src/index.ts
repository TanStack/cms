/** Server-only policy evaluation. Send resolve(context) booleans to the browser. */
export type FlagAudience = 'admin' | 'signed-in'
export type FlagRule =
  | 'off'
  | 'admin-only'
  | 'signed-in'
  | 'everyone'
  | { allow: ReadonlyArray<FlagAudience> }
export interface FlagContext {
  user?: { id: string; isAdmin?: boolean } | null
  role?: string | null
}
export function defineFlags<const Rules extends Record<string, FlagRule>>(
  rules: Rules,
) {
  const policy = structuredClone(rules)
  function enabled(name: keyof Rules, context: FlagContext): boolean {
    if (!Object.hasOwn(policy, name)) return false
    const rule = policy[name]
    const signedIn = !!context.user?.id
    const admin =
      signedIn && (context.role === 'admin' || context.user?.isAdmin === true)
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
  return {
    enabled,
    resolve: (context: FlagContext): { [Key in keyof Rules]: boolean } =>
      Object.fromEntries(
        Object.keys(policy).map((name) => [name, enabled(name, context)]),
      ) as { [Key in keyof Rules]: boolean },
  }
}
