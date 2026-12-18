import { describe, it, expect } from 'vitest'
import { parseTesouroCsv, bondKey } from './tesouroService.js'
import { buildTaxRows } from './investmentAdvancedService.js'
import { computePosition } from './investmentService.js'
import { isTriggered } from './priceAlertService.js'
import type { InvestmentTransaction } from '../db/schema.js'

describe('parseTesouroCsv', () => {
  const csv = [
    'Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha',
    'Tesouro IPCA+;15/05/2035;16/12/2026;7,10;7,22;2.145,30;2.120,11;2.118,90',
    'Tesouro IPCA+;15/05/2035;17/12/2026;7,05;7,17;2.150,00;2.125,00;2.123,45',
    'Tesouro Selic;01/03/2029;17/12/2026;0,05;0,06;16.900,12;16.890,00;16.889,77',
    'Tesouro Prefixado;01/01/2027;17/12/2026;;;;;',
    '',
  ].join('\r\n')

  it('fica com o preço mais recente de cada título', () => {
    const map = parseTesouroCsv(csv)
    expect(map.size).toBe(2)
    const ipca = map.get(bondKey('Tesouro IPCA+', '2035-05-15'))!
    expect(ipca.baseDate).toBe('2026-12-17')
    expect(ipca.basePrice).toBeCloseTo(2123.45)
    expect(ipca.buyRate).toBeCloseTo(7.05)
    expect(map.get(bondKey('tesouro selic', '2029-03-01'))!.basePrice).toBeCloseTo(16889.77)
  })

  it('reclama se o formato mudar', () => {
    expect(() => parseTesouroCsv('a;b;c\n1;2;3')).toThrow()
  })
})

function tx(operation: string, quantity: number, unitPrice: number, date: string, fees = 0): InvestmentTransaction {
  return { id: date + operation, investmentId: 'i', operation, quantity, unitPrice, fees, date, createdAt: null, userId: 'u' }
}

describe('computePosition com eventos', () => {
  it('desdobramento muda a quantidade e mantém o custo', () => {
    const p = computePosition([tx('compra', 100, 4000, '2026-01-02'), tx('desdobramento', 2, 0, '2026-02-01')])
    expect(p.quantity).toBe(200)
    expect(p.investedTotal).toBe(400000)
    expect(p.averagePrice).toBe(2000)
  })
  it('grupamento 10 para 1', () => {
    const p = computePosition([tx('compra', 1000, 100, '2026-01-02'), tx('desdobramento', 0.1, 0, '2026-02-01')])
    expect(p.quantity).toBe(100)
    expect(p.averagePrice).toBe(1000)
  })
  it('bonificação entra com o custo atribuído', () => {
    const p = computePosition([tx('compra', 100, 1000, '2026-01-02'), tx('bonificacao', 10, 500, '2026-02-01')])
    expect(p.quantity).toBe(110)
    expect(p.investedTotal).toBe(105000)
  })
})

describe('buildTaxRows (prejuízo acumulado)', () => {
  it('leva o prejuízo para os meses seguintes e abate o lucro tributável', () => {
    const { rows, carry } = buildTaxRows([
      { month: '2026-01', assetClass: 'acao', salesTotal: 3_000_000, profit: -500_000 },
      { month: '2026-02', assetClass: 'acao', salesTotal: 2_500_000, profit: 300_000 },
      { month: '2026-03', assetClass: 'etf', salesTotal: 1_000_000, profit: 400_000 },
    ])
    expect(rows[1].lossUsed).toBe(300_000)
    expect(rows[1].taxDue).toBe(0)
    expect(rows[2].lossUsed).toBe(200_000)
    expect(rows[2].taxableProfit).toBe(200_000)
    expect(rows[2].taxDue).toBe(30_000)
    expect(carry.comum).toBe(0)
  })

  it('lucro isento (até 20 mil em ações) não consome prejuízo; FII separado', () => {
    const { rows, carry } = buildTaxRows([
      { month: '2026-01', assetClass: 'fii', salesTotal: 500_000, profit: -100_000 },
      { month: '2026-02', assetClass: 'acao', salesTotal: 1_000_000, profit: 200_000 },
      { month: '2026-03', assetClass: 'acao', salesTotal: 3_000_000, profit: 50_000 },
    ])
    expect(rows[1].exempt).toBe(true)
    expect(rows[1].lossUsed).toBe(0)
    expect(rows[2].lossUsed).toBe(0) // prejuízo de FII não abate ações
    expect(rows[2].taxDue).toBe(7_500)
    expect(carry.fii).toBe(100_000)
  })
})

describe('isTriggered', () => {
  it('acima e abaixo', () => {
    expect(isTriggered('acima', 4000, 4001)).toBe(true)
    expect(isTriggered('acima', 4000, 3999)).toBe(false)
    expect(isTriggered('abaixo', 3000, 3000)).toBe(true)
    expect(isTriggered('abaixo', 3000, 3100)).toBe(false)
  })
})
