import { describe, expectTypeOf, it } from 'vitest'
import type {
  EvacuateWpOptions,
  EvacuateWpResult,
  EvacuationProgressStep,
  RedirectMapping,
  WpIrEntity,
} from '../src/index'
import type {
  MigrationIrEntity,
  MigrationOptions,
  MigrationRedirect,
  MigrationResult,
  MigrationSource,
  MigrationSourceResult,
} from '../src/index'

describe('generic migration contract', () => {
  it('WP IR entity satisfies the generic IR entity', () => {
    expectTypeOf<WpIrEntity>().toMatchTypeOf<MigrationIrEntity>()
  })

  it('WP options satisfy the generic migration options', () => {
    // The generic options are parameterized with the WP step type (the
    // `onProgress` listener parameter is contravariant), exactly as
    // `EvacuateWpOptions extends MigrationOptions<EvacuationProgressStep>`.
    expectTypeOf<EvacuateWpOptions>().toMatchTypeOf<
      MigrationOptions<EvacuationProgressStep>
    >()
  })

  it('WP redirect mapping satisfies the generic redirect', () => {
    expectTypeOf<RedirectMapping>().toMatchTypeOf<MigrationRedirect>()
  })

  it('WP result satisfies the generic migration result', () => {
    expectTypeOf<EvacuateWpResult>().toMatchTypeOf<
      MigrationResult<EvacuateWpResult['documents'][number], RedirectMapping>
    >()
  })

  it('a source yielding WP entities satisfies the generic source contract', () => {
    // A hypothetical WordPress source adapter implements the generic seam.
    const wpSource: MigrationSource<EvacuateWpResult['site'], WpIrEntity> = {
      name: 'wordpress',
      async collect(): Promise<
        MigrationSourceResult<EvacuateWpResult['site'], WpIrEntity>
      > {
        return { site: {} as EvacuateWpResult['site'], entities: [] }
      },
    }
    expectTypeOf(wpSource).toMatchTypeOf<
      MigrationSource<EvacuateWpResult['site'], WpIrEntity>
    >()
  })
})
