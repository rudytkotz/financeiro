import { describe, it, expect } from 'vitest'
import { matchRule } from './ruleService.js'

const rules = [
  { id: 'a', matchText: 'uber', categoryId: 'transporte', dependentId: null, accountId: null },
  { id: 'b', matchText: 'Uber Eats', categoryId: 'alimentacao', dependentId: null, accountId: null },
  { id: 'c', matchText: 'farmácia', categoryId: 'saude', dependentId: 'mae', accountId: null },
]

describe('matchRule', () => {
  it('ignora maiúsculas e acentos', () => {
    expect(matchRule('FARMACIA SAO JOAO', rules)?.ruleId).toBe('c')
    expect(matchRule('UBER *TRIP 123', rules)?.categoryId).toBe('transporte')
  })
  it('a regra mais específica (texto mais longo) vence', () => {
    expect(matchRule('UBER EATS *PEDIDO', rules)?.ruleId).toBe('b')
  })
  it('sem regra que case', () => {
    expect(matchRule('Mercado Livre', rules)).toBeNull()
  })
})
