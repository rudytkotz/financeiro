import { describe, it, expect } from 'vitest'
import { effectiveBudget, computeCarryOver } from './budgetService.js'

const b = (month: string, amount: number, rollover = false) => ({ id: month, categoryId: 'c', month, amount, rollover })

describe('orçamento que se repete', () => {
  it('vale até ser alterado', () => {
    const rows = [b('2026-01', 50000), b('2026-04', 70000), b('2026-06', 0)]
    expect(effectiveBudget(rows, '2025-12')).toBeNull()
    expect(effectiveBudget(rows, '2026-03')?.amount).toBe(50000)
    expect(effectiveBudget(rows, '2026-05')?.amount).toBe(70000)
    expect(effectiveBudget(rows, '2026-09')?.amount).toBe(0)
  })

  it('acumula a sobra e zera quando estoura ou desliga', () => {
    const rows = [b('2026-01', 10000, true)]
    const spent = new Map([['2026-01', 6000], ['2026-02', 8000], ['2026-03', 20000]])
    // jan sobra 4000; fev: 10000 + 4000 − 8000 = 6000
    expect(computeCarryOver(rows, spent, '2026-02')).toBe(4000)
    expect(computeCarryOver(rows, spent, '2026-03')).toBe(6000)
    // março estourou: abril começa sem sobra
    expect(computeCarryOver(rows, spent, '2026-04')).toBe(0)
    // sem acúmulo, nada passa
    expect(computeCarryOver([b('2026-01', 10000)], spent, '2026-02')).toBe(0)
  })
})
