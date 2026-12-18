import { describe, it, expect } from 'vitest'
import { detectSubscriptions, subscriptionKey } from './subscriptionService.js'

const c = (description: string, amount: number, date: string) => ({ description, amount, date, month: date.slice(0, 7), categoryId: null, accountId: null, paymentMethod: 'credito' })

describe('detecção de assinaturas', () => {
  it('normaliza descrições com códigos', () => {
    expect(subscriptionKey('NETFLIX.COM *123456')).toBe(subscriptionKey('Netflix.com 98765'))
  })
  it('encontra cobrança mensal parecida e aumento de preço', () => {
    const charges = [
      c('NETFLIX.COM 1', 3990, '2026-09-12'), c('NETFLIX.COM 2', 3990, '2026-10-12'),
      c('NETFLIX.COM 3', 3990, '2026-11-12'), c('NETFLIX.COM 4', 4490, '2026-12-12'),
      c('Mercado X', 25000, '2026-10-02'), c('Mercado X', 9000, '2026-11-20'), c('Mercado X', 40000, '2026-12-05'),
      c('Spotify', 2190, '2026-07-01'), c('Spotify', 2190, '2026-08-01'), c('Spotify', 2190, '2026-09-01'),
    ]
    const r = detectSubscriptions(charges, new Set(), '2026-12')
    expect(r.map((s) => s.key)).toEqual([subscriptionKey('netflix')])
    expect(r[0]).toMatchObject({ dayOfMonth: 12, lastAmount: 4490, previousAmount: 3990, chargedThisMonth: true })
    expect(r[0].priceIncreasePct).toBeCloseTo(12.5)
  })
  it('ignora o que já é recorrente', () => {
    const charges = [c('Academia', 9900, '2026-10-05'), c('Academia', 9900, '2026-11-05'), c('Academia', 9900, '2026-12-05')]
    expect(detectSubscriptions(charges, new Set(['academia']), '2026-12')).toHaveLength(0)
  })
})
