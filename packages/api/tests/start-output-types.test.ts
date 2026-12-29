import { expectTypeOf, it } from 'vitest'
import type {
  listUserRoleMappings,
  releasesGoLive,
  releasesList,
  releasesRollback,
  setUserRole,
} from '../src/start'
import type { OpOutput } from '../src/ops'

it('preserves operation output types on Start server functions', () => {
  expectTypeOf<Awaited<ReturnType<typeof releasesList>>>().toEqualTypeOf<
    OpOutput<'releasesList'>
  >()
  expectTypeOf<Awaited<ReturnType<typeof releasesGoLive>>>().toEqualTypeOf<
    OpOutput<'releasesGoLive'>
  >()
  expectTypeOf<Awaited<ReturnType<typeof releasesRollback>>>().toEqualTypeOf<
    OpOutput<'releasesRollback'>
  >()
  expectTypeOf<
    Awaited<ReturnType<typeof listUserRoleMappings>>
  >().toEqualTypeOf<OpOutput<'listUserRoleMappings'>>()
  expectTypeOf<Awaited<ReturnType<typeof setUserRole>>>().toEqualTypeOf<
    OpOutput<'setUserRole'>
  >()
})
