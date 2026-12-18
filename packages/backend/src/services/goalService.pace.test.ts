import { describe, it, expect } from 'vitest'
import { goalPace } from './goalService.js'

describe('ritmo da meta', () => {
  it('calcula quanto guardar por mês e detecta atraso', () => {
    // Meta de 12.000 criada em jan, prazo dez; em jul (metade) tem só 3.000
    const r = goalPace({ target: 1200000, current: 300000, targetDate: '2026-12-31', createdAt: '2026-01-01', today: '2026-07-01' })
    expect(r.monthsLeft).toBe(6)
    expect(r.monthlyNeeded).toBe(150000)
    expect(r.pace).toBe('atrasada')
    const ok = goalPace({ target: 1200000, current: 700000, targetDate: '2026-12-31', createdAt: '2026-01-01', today: '2026-07-01' })
    expect(ok.pace).toBe('no_ritmo')
  })
  it('casos sem prazo, concluída e vencida', () => {
    expect(goalPace({ target: 100, current: 100, targetDate: null, createdAt: null, today: '2026-01-01' }).pace).toBe('concluida')
    expect(goalPace({ target: 100, current: 10, targetDate: null, createdAt: null, today: '2026-01-01' }).pace).toBe('sem_prazo')
    expect(goalPace({ target: 100, current: 10, targetDate: '2025-12-01', createdAt: null, today: '2026-01-01' })).toMatchObject({ pace: 'vencida', monthlyNeeded: 90 })
  })
})
