import { expect, it } from 'vitest'
import { createFlagsStore, flagEnabled, resolveFlags } from '../src/flags'
import type { FlagContext } from '../src/flags'

const contexts: Array<FlagContext> = [
  { user: null },
  { user: { id: 'member' } },
  { user: { id: 'admin' }, role: 'admin' },
]

it.each([
  ['off', [false, false, false]],
  ['admin-only', [false, false, true]],
  ['signed-in', [false, true, true]],
  ['everyone', [true, true, true]],
] as const)(
  'evaluates %s across anonymous, member, admin',
  (rule, expected) => {
    expect(contexts.map((context) => flagEnabled(rule, context))).toEqual(
      expected,
    )
    expect(
      contexts.map((context) => resolveFlags({ search: rule }, context).search),
    ).toEqual(expected)
  },
)

it('supports audience lists and does not grant admin access without a user', () => {
  const rules = {
    translate: { allow: ['admin', 'signed-in'] },
    summarize: { allow: ['admin'] },
  } as const
  expect(resolveFlags(rules, contexts[0]!)).toEqual({
    translate: false,
    summarize: false,
  })
  expect(resolveFlags(rules, contexts[1]!)).toEqual({
    translate: true,
    summarize: false,
  })
  expect(flagEnabled({ allow: ['admin'] }, { user: null, role: 'admin' })).toBe(
    false,
  )
})

it('supports a predicate rule for app-specific logic', () => {
  const rule = (ctx: FlagContext) => ctx.user?.id === 'member'
  expect(contexts.map((c) => flagEnabled(rule, c))).toEqual([
    false,
    true,
    false,
  ])
})

it('exposes a reactive flags store', () => {
  const store = createFlagsStore<Record<string, boolean>>({ a: true, b: false })
  const seen: Array<Record<string, boolean>> = []
  const unsubscribe = store.subscribe((flags) => seen.push({ ...flags }))
  expect(store.get()).toEqual({ a: true, b: false })
  expect(store.enabled('a')).toBe(true)
  expect(store.enabled('b')).toBe(false)
  expect(store.enabled('missing')).toBe(false)
  store.set({ a: false, b: true })
  expect(store.enabled('b')).toBe(true)
  expect(seen).toEqual([
    { a: true, b: false },
    { a: false, b: true },
  ])
  unsubscribe()
  store.set({ a: true, b: true })
  expect(seen).toHaveLength(2)
})

it('exposes the underlying tanstack store for selector-based consumers', () => {
  const flags = createFlagsStore<Record<string, boolean>>({ a: true, b: false })
  // Raw store.subscribe fires on change only (not immediately), unlike the
  // Svelte-compatible subscribe(run) wrapper.
  const selected: Array<boolean> = []
  const sub = flags.store.subscribe(() => selected.push(flags.store.state.b))
  expect(selected).toHaveLength(0)
  flags.set({ a: true, b: true })
  expect(flags.store.state).toEqual({ a: true, b: true })
  expect(selected).toEqual([true])
  sub.unsubscribe()
  flags.set({ a: false, b: false })
  expect(selected).toEqual([true])
})
