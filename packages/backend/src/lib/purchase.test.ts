import { describe, it, expect } from 'vitest'
import { offsetMonth, computePurchaseId, purchaseIdForInstallment } from './purchase.js'

describe('offsetMonth', () => {
  it('desloca meses atravessando anos', () => {
    expect(offsetMonth('2026-11', 2)).toBe('2027-01')
    expect(offsetMonth('2026-01', -1)).toBe('2025-12')
    expect(offsetMonth('2026-05', 0)).toBe('2026-05')
    expect(offsetMonth('2026-12', -24)).toBe('2024-12')
  })
})

describe('purchaseId', () => {
  const user = '11111111-1111-1111-1111-111111111111'

  it('bate com a fórmula SQL da migration 0025 (md5(...)::uuid)', () => {
    // valor obtido rodando a migration no Postgres para a mesma compra
    expect(computePurchaseId(user, 'LOJA A', 3, 10000, '2026-11')).toBe('35f8c44d-54e3-2f65-3508-6fd7c0fa47f3')
  })

  it('é o mesmo para todas as parcelas da mesma compra, em qualquer fatura', () => {
    const p1 = purchaseIdForInstallment(user, { description: 'LOJA A', amount: 10000, installmentCurrent: 1, installmentTotal: 3 }, '2026-11')
    const p2 = purchaseIdForInstallment(user, { description: 'LOJA A', amount: 10000, installmentCurrent: 2, installmentTotal: 3 }, '2026-12')
    const p3 = purchaseIdForInstallment(user, { description: 'LOJA A', amount: 10000, installmentCurrent: 3, installmentTotal: 3 }, '2027-01')
    expect(p1).toBe(p2)
    expect(p2).toBe(p3)
  })

  it('difere entre compras distintas com o mesmo número de parcelas', () => {
    const a = purchaseIdForInstallment(user, { description: 'LOJA A', amount: 10000, installmentCurrent: 1, installmentTotal: 3 }, '2026-11')
    const b = purchaseIdForInstallment(user, { description: 'LOJA B', amount: 5000, installmentCurrent: 1, installmentTotal: 3 }, '2026-11')
    const aLater = purchaseIdForInstallment(user, { description: 'LOJA A', amount: 10000, installmentCurrent: 1, installmentTotal: 3 }, '2026-12')
    expect(a).not.toBe(b)
    expect(a).not.toBe(aLater)
  })

  it('é null para compras à vista', () => {
    expect(purchaseIdForInstallment(user, { description: 'X', amount: 1, installmentCurrent: null, installmentTotal: null }, '2026-11')).toBeNull()
    expect(purchaseIdForInstallment(user, { description: 'X', amount: 1, installmentCurrent: 1, installmentTotal: 1 }, '2026-11')).toBeNull()
  })
})
