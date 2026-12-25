import { describe, expect, it } from 'vitest'
import { emptyCollateralForm, filterCollateral, parseCollateralForm, parseTags, type SalesCollateral } from './salesCollateral'

describe('sales collateral', () => {
  it('cleans tags and keeps known divisions only', () => {
    expect(parseTags(' Uniforms, uniforms ,, Hotels')).toEqual(['uniforms', 'hotels'])
    const r = parseCollateralForm({ ...emptyCollateralForm(), title: ' Hotel uniforms ', divisions: ['01', '99'], tags: 'Hotels' })
    expect(r.ok && r.row).toMatchObject({ title: 'Hotel uniforms', divisions: ['01'], tags: ['hotels'], review_on: null })
  })

  it('needs a title and an https link', () => {
    expect(parseCollateralForm(emptyCollateralForm()).ok).toBe(false)
    expect(parseCollateralForm({ ...emptyCollateralForm(), title: 'x', file_url: 'http://a.b' }).ok).toBe(false)
  })

  it('filters by words, category and division', () => {
    const rows = [
      { id: '1', title: 'Hotel uniforms', category: 'brochure', divisions: ['01'], tags: ['hotels'], description: '' },
      { id: '2', title: 'Medical tours', category: 'case_study', divisions: ['05'], tags: [], description: 'Care' },
    ] as unknown as SalesCollateral[]
    expect(filterCollateral(rows, { q: 'hotel' }).map((r) => r.id)).toEqual(['1'])
    expect(filterCollateral(rows, { division: '05' }).map((r) => r.id)).toEqual(['2'])
    expect(filterCollateral(rows, { category: 'brochure', q: 'care' })).toEqual([])
  })
})
