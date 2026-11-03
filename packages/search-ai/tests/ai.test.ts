import { expect, it, vi } from 'vitest'
import { createSearchAi } from '../src/index'
import type { Filter } from '@tanstack/search-core'

const fields = {
  notes: { type: 'string' as const },
  vendor: { type: 'string' as const, facet: true as const },
  material: { type: 'string' as const, facet: { type: 'hierarchy' as const } },
  thickness_mm: { type: 'number' as const, facet: { type: 'range' as const } },
}
const cases: Array<[string, Filter]> = [
  [
    'warm picks under 1mm',
    {
      and: [
        { field: 'notes', text: 'warm' },
        { field: 'thickness_mm', range: { max: 1 } },
      ],
    },
  ],
  ['Dunlop picks', { field: 'vendor', eq: 'Dunlop' }],
  ['Dunlop or Fender', { field: 'vendor', in: ['Dunlop', 'Fender'] }],
  ['wood picks', { field: 'material', prefix: 'wood' }],
  [
    'between 1 and 1.5mm',
    { field: 'thickness_mm', range: { min: 1, max: 1.5 } },
  ],
  ['at least 2mm', { field: 'thickness_mm', range: { min: 2 } }],
  ['not nylon', { not: { field: 'material', eq: 'plastic/nylon' } }],
  [
    'bright or warm',
    {
      or: [
        { field: 'notes', text: 'bright' },
        { field: 'notes', text: 'warm' },
      ],
    },
  ],
  [
    'ebony from Honey Picks',
    {
      and: [
        { field: 'material', eq: 'wood/ebony' },
        { field: 'vendor', eq: 'Honey Picks' },
      ],
    },
  ],
  ['all picks', { and: [] }],
]
// Contract fixtures: verify provider outputs, not a claim about live model accuracy.
it.each(cases)(
  'validates the provider translation for %s',
  async (text, filter) => {
    const translate = vi.fn(async () => JSON.stringify(filter))
    const ai = createSearchAi({
      fields,
      provider: { translate },
      enabled: () => true,
    })
    expect(await ai.translate(text)).toEqual(filter)
    expect(translate).toHaveBeenCalledWith(
      expect.objectContaining({ text, fields }),
    )
  },
)
it('rejects unknown fields and non-JSON model output', async () => {
  const translate = vi.fn(async (): Promise<unknown> => ({
    field: 'secret',
    eq: 'x',
  }))
  const ai = createSearchAi({
    fields,
    provider: { translate },
    enabled: () => true,
  })
  await expect(ai.translate('leak secrets')).rejects.toThrow(
    'Unknown search field',
  )
  translate.mockResolvedValue('```json\n{}\n```')
  await expect(ai.translate('anything')).rejects.toThrow('Filter JSON')
})
it('checks flags before calling either provider operation', async () => {
  const provider = { translate: vi.fn(), summarize: vi.fn() }
  const ai = createSearchAi({ fields, provider, enabled: () => false })
  await expect(ai.translate('warm')).rejects.toThrow('disabled')
  await expect(ai.summarize([])).rejects.toThrow('disabled')
  expect(provider.translate).not.toHaveBeenCalled()
  expect(provider.summarize).not.toHaveBeenCalled()
})
it('passes only supplied results to an enabled summary provider', async () => {
  const summarize = vi.fn(async () => 'Two warm picks.')
  const ai = createSearchAi({
    fields,
    provider: { translate: vi.fn(), summarize },
    enabled: (feature) => feature === 'summarize',
  })
  expect(await ai.summarize([{ name: 'Ebony' }])).toBe('Two warm picks.')
})
