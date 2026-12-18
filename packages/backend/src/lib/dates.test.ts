import { describe, it, expect } from 'vitest'
import { nowParts, addDaysISO, shiftMonthISO, todayISO } from './dates.js'

describe('datas no fuso de Brasília', () => {
  it('hora e dia da semana usam o fuso do app', () => {
    // 2026-12-20 10:30 UTC = domingo 07:30 em Brasília
    expect(nowParts(new Date('2026-12-20T10:30:00Z'))).toEqual({ hour: 7, weekday: 0, day: 20 })
    // 2027-01-01 02:00 UTC = 31/12 23h em Brasília (quinta)
    expect(nowParts(new Date('2027-01-01T02:00:00Z'))).toEqual({ hour: 23, weekday: 4, day: 31 })
    expect(todayISO(new Date('2027-01-01T02:00:00Z'))).toBe('2026-12-31')
  })
  it('soma dias e meses', () => {
    expect(addDaysISO('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDaysISO('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftMonthISO('2026-01', -1)).toBe('2025-12')
    expect(shiftMonthISO('2026-11', 14)).toBe('2028-01')
  })
})
