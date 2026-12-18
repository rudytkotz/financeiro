import { describe, it, expect } from 'vitest'
import { suggestRuleText } from './rules'

describe('suggestRuleText', () => {
  it('limpa códigos e números', () => {
    expect(suggestRuleText('UBER *TRIP 123')).toBe('UBER')
    expect(suggestRuleText('PAG*IFOOD SP')).toBe('IFOOD')
    expect(suggestRuleText('Farmácia São João')).toBe('Farmácia')
    expect(suggestRuleText('BK 0123')).toBe('BK')
  })
})
