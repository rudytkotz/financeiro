import { describe, it, expect } from 'vitest'
import { buildSchedule, pricePayment, summarize, annualToMonthly } from './amortization.js'

describe('tabela Price e SAC', () => {
  it('Price: parcela fixa e saldo zera', () => {
    // 10.000 a 1% a.m. em 12x → parcela ≈ 888,49
    expect(pricePayment(1_000_000, 1, 12)).toBe(88849)
    const rows = buildSchedule({ principal: 1_000_000, monthlyRate: 1, installments: 12, system: 'price' })
    expect(rows).toHaveLength(12)
    expect(rows[0].interest).toBe(10000)
    expect(rows[11].balance).toBe(0)
    expect(rows.slice(0, 11).every((r) => r.payment === 88849)).toBe(true)
  })
  it('SAC: amortização constante e parcela caindo', () => {
    const rows = buildSchedule({ principal: 1_200_000, monthlyRate: 1, installments: 12, system: 'sac' })
    expect(rows[0].amortization).toBe(100000)
    expect(rows[0].payment).toBe(112000)
    expect(rows[11].payment).toBe(101000)
    expect(rows[11].balance).toBe(0)
  })
  it('amortização extra reduz prazo ou parcela e economiza juros', () => {
    const base = { principal: 1_000_000, monthlyRate: 1, installments: 24, system: 'price' as const }
    const normal = summarize(buildSchedule(base))
    const prazo = buildSchedule(base, [{ afterInstallment: 6, amount: 300_000, mode: 'prazo' }])
    const parcela = buildSchedule(base, [{ afterInstallment: 6, amount: 300_000, mode: 'parcela' }])
    expect(prazo.length).toBeLessThan(24)
    expect(parcela.length).toBe(24)
    expect(parcela[6].payment).toBeLessThan(parcela[5].payment)
    expect(summarize(prazo).totalInterest).toBeLessThan(summarize(parcela).totalInterest)
    expect(summarize(parcela).totalInterest).toBeLessThan(normal.totalInterest)
    expect(prazo.at(-1)!.balance).toBe(0)
  })
  it('converte taxa anual em mensal', () => {
    expect(annualToMonthly(12.6825)).toBeCloseTo(1, 3)
  })
})
