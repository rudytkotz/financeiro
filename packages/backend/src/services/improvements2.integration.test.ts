/**
 * Integração com Postgres (melhorias 2 e 8 a 21). Só roda com INTEGRATION_DB=1
 * e DATABASE_URL apontando para um banco migrado e descartável.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const RUN = process.env.INTEGRATION_DB === '1'

describe.skipIf(!RUN)('melhorias 2 e 8 a 21 (Postgres)', async () => {
  const { db } = await import('../db/index.js')
  const { users, accounts, categories } = await import('../db/schema.js')
  const tx = await import('./transactionService.js')
  const { todayISO, currentMonthISO, addDaysISO, shiftMonthISO } = await import('../lib/dates.js')

  const today = todayISO()
  const month = currentMonthISO()
  let userId = ''
  let checking = ''
  let catFood = ''

  beforeAll(async () => {
    const [u] = await db.insert(users).values({ username: `t_${randomUUID().slice(0, 8)}`, passwordHash: 'x' }).returning()
    userId = u.id
    const [a1] = await db.insert(accounts).values({ name: 'Corrente', type: 'corrente', initialBalance: 100000, userId }).returning()
    checking = a1.id
    const [c1] = await db.insert(categories).values({ name: `Alimentação ${randomUUID().slice(0, 4)}`, userId }).returning()
    catFood = c1.id
  })

  it('2: rotina diária roda uma vez por dia', async () => {
    const { claimJob } = await import('../lib/scheduler.js')
    const job = `test_${randomUUID().slice(0, 8)}`
    expect(await claimJob(job, '2026-01-01')).toBe(true)
    expect(await claimJob(job, '2026-01-01')).toBe(false)
    expect(await claimJob(job, '2026-01-02')).toBe(true)
  })

  it('2: resumo semanal e fechamento mensal', async () => {
    const notif = await import('./notificationService.js')
    await tx.createTransaction({ date: today, description: 'Mercado', amount: 12345, categoryId: catFood, accountId: checking, paymentMethod: 'debito' }, userId)
    await tx.createTransaction({ date: today, description: 'Salário', amount: 500000, kind: 'receita', categoryId: catFood, accountId: checking, paymentMethod: 'pix' }, userId)
    const week = await notif.buildWeeklySummary(userId, today)
    expect(week).toContain('Resumo da semana')
    expect(week).toContain('123,45')
    const close = await notif.buildMonthlyClose(userId, month)
    expect(close).toContain('Sobrou')
    expect(close).toContain('5.000,00')
    expect(await notif.buildMonthlyClose(userId, shiftMonthISO(month, -24))).toBeNull()
    void addDaysISO
  })
})
