import { describe, it, expect } from 'vitest'
import { openInvoiceMonth, invoiceStatus } from './invoiceService.js'

describe('openInvoiceMonth', () => {
  it('fecha antes do vencimento no mesmo mês', () => {
    expect(openInvoiceMonth(3, 10, '2026-12-02')).toBe('2026-12')
    expect(openInvoiceMonth(3, 10, '2026-12-03')).toBe('2026-12')
    expect(openInvoiceMonth(3, 10, '2026-12-04')).toBe('2027-01')
  })
  it('fecha no mês anterior ao vencimento', () => {
    expect(openInvoiceMonth(27, 5, '2026-12-20')).toBe('2027-01')
    expect(openInvoiceMonth(27, 5, '2026-12-28')).toBe('2027-02')
  })
  it('dia de fechamento maior que o mês', () => {
    expect(openInvoiceMonth(31, 8, '2027-02-28')).toBe('2027-03')
  })
})

describe('invoiceStatus', () => {
  const base = { closingDate: '2026-12-03', dueDate: '2026-12-10' }
  it('cobre todos os estados', () => {
    expect(invoiceStatus({ ...base, total: 0, paid: 0, today: '2026-12-05' })).toBe('vazia')
    expect(invoiceStatus({ ...base, total: 100, paid: 0, today: '2026-12-01' })).toBe('aberta')
    expect(invoiceStatus({ ...base, total: 100, paid: 0, today: '2026-12-05' })).toBe('fechada')
    expect(invoiceStatus({ ...base, total: 100, paid: 40, today: '2026-12-05' })).toBe('parcial')
    expect(invoiceStatus({ ...base, total: 100, paid: 100, today: '2026-12-05' })).toBe('paga')
    expect(invoiceStatus({ ...base, total: 100, paid: 40, today: '2026-12-11' })).toBe('vencida')
  })
})
