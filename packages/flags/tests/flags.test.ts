import { expect, it } from 'vitest'
import { defineFlags } from '../src/index'

const contexts = [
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
    const flags = defineFlags({ search: rule })
    expect(contexts.map((context) => flags.enabled('search', context))).toEqual(
      expected,
    )
    expect(contexts.map((context) => flags.resolve(context).search)).toEqual(
      expected,
    )
  },
)
it('supports audience lists and does not grant admin access without a user', () => {
  const flags = defineFlags({
    translate: { allow: ['admin', 'signed-in'] },
    summarize: { allow: ['admin'] },
  })
  expect(flags.resolve(contexts[0])).toEqual({
    translate: false,
    summarize: false,
  })
  expect(flags.resolve(contexts[1])).toEqual({
    translate: true,
    summarize: false,
  })
  expect(flags.enabled('summarize', { user: null, role: 'admin' })).toBe(false)
})
