/**
 * Teste de integração com Postgres de verdade (contas a pagar, recorrentes,
 * regras, revisão e faturas). Só roda com INTEGRATION_DB=1 e DATABASE_URL
 * apontando para um banco migrado e descartável.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const RUN = process.env.INTEGRATION_DB === '1'

describe.skipIf(!RUN)('contas a pagar, recorrentes, regras, revisão e faturas (Postgres)', async () => {
  const { db } = await import('../db/index.js')
  const { users, accounts, categories, transactions } = await import('../db/schema.js')
  const { eq, and } = await import('drizzle-orm')
  const tx = await import('./transactionService.js')
  const { listAccounts } = await import('./accountService.js')
  const rec = await import('./recurringService.js')
  const rules = await import('./ruleService.js')
  const { suggestCategories } = await import('./importService.js')
  const inv = await import('./invoiceService.js')
  const { todayISO, currentMonthISO } = await import('../lib/dates.js')

  const today = todayISO()
  const addDays = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + n)
    return d.toISOString().slice(0, 10)
  }
  const shift = (ym: string, n: number) => {
    const [y, m] = ym.split('-').map(Number)
    const d = new Date(Date.UTC(y, m - 1 + n, 1))
    return d.toISOString().slice(0, 7)
  }

  let userId = ''
  let checking = ''
  let card = ''
  let catFood = ''
  let catTransport = ''

  beforeAll(async () => {
    const [u] = await db.insert(users).values({ username: `t_${randomUUID().slice(0, 8)}`, passwordHash: 'x' }).returning()
    userId = u.id
    const [a1] = await db.insert(accounts).values({ name: 'Corrente', type: 'corrente', initialBalance: 100000, userId }).returning()
    const [a2] = await db.insert(accounts).values({ name: 'Cartão', type: 'cartao', closingDay: 3, dueDay: 10, creditLimit: 500000, userId }).returning()
    checking = a1.id
    card = a2.id
    const [c1] = await db.insert(categories).values({ name: 'Alimentação', userId }).returning()
    const [c2] = await db.insert(categories).values({ name: 'Transporte', userId }).returning()
    catFood = c1.id
    catTransport = c2.id
  })

  it('status padrão: passado pago, futuro a pagar, cartão sempre realizado', async () => {
    const past = await tx.createTransaction({ date: addDays(-1), description: 'Mercado', amount: 10000, categoryId: catFood, accountId: checking, paymentMethod: 'debito' }, userId)
    const future = await tx.createTransaction({ date: addDays(3), description: 'Luz', amount: 20000, categoryId: catFood, accountId: checking, paymentMethod: 'pix' }, userId)
    const cardFuture = await tx.createTransaction({ date: addDays(3), description: 'Loja', amount: 5000, categoryId: catFood, accountId: card }, userId)
    expect(past.paid).toBe(true)
    expect(future.paid).toBe(false)
    expect(cardFuture.paid).toBe(true)

    const acc = (await listAccounts(userId)).find((a) => a.id === checking)!
    expect(acc.currentBalance).toBe(100000 - 10000)
    // A luz vence em 3 dias: entra no previsto só se ainda for este mês
    const sameMonth = addDays(3).slice(0, 7) === currentMonthISO()
    expect(acc.projectedBalance).toBe(sameMonth ? 100000 - 30000 : 100000 - 10000)

    const bills = await tx.listBills(userId, 7)
    expect(bills.upcoming.map((t) => t.id)).toContain(future.id)

    const paid = await tx.payTransaction(future.id, { amount: 21000 }, userId)
    expect(paid.paid).toBe(true)
    expect(paid.amount).toBe(21000)
    expect(paid.paidAt).toBe(today)
    const back = await tx.unpayTransaction(future.id, userId)
    expect(back.paid).toBe(false)
    expect(back.paidAt).toBeNull()
  })

  it('parcelado no pix: 1ª paga, demais a pagar', async () => {
    const first = await tx.createTransaction({ date: today, description: 'Curso', amount: 30000, categoryId: catFood, accountId: checking, paymentMethod: 'pix', installmentTotal: 3 }, userId)
    const rows = await db.select().from(transactions).where(eq(transactions.purchaseId, first.purchaseId!))
    expect(rows.filter((r) => r.paid).length).toBe(1)
    expect(rows.filter((r) => !r.paid).length).toBe(2)
  })

  it('recorrente: gera mês atual e próximo a pagar, acompanha edição e pausa', async () => {
    const month = currentMonthISO()
    const model = await rec.createRecurring({ description: 'Aluguel', amount: 150000, dayOfMonth: 28, startMonth: month, accountId: checking, categoryId: catFood }, userId)
    let occ = await db.select().from(transactions).where(and(eq(transactions.recurringId, model.id), eq(transactions.userId, userId)))
    expect(occ.map((o) => o.referenceMonth).sort()).toEqual([month, shift(month, 1)])
    expect(occ.every((o) => !o.paid)).toBe(true)

    // idempotente
    expect(await rec.materializeUpcoming(userId)).toBe(0)

    await rec.updateRecurring(model.id, { amount: 160000 }, userId)
    occ = await db.select().from(transactions).where(eq(transactions.recurringId, model.id))
    const future = occ.filter((o) => o.date >= today)
    expect(future.length).toBeGreaterThan(0)
    expect(future.every((o) => o.amount === 160000)).toBe(true)

    await rec.updateRecurring(model.id, { active: false }, userId)
    occ = await db.select().from(transactions).where(eq(transactions.recurringId, model.id))
    expect(occ.filter((o) => o.date >= today && !o.paid).length).toBe(0)
  })

  it('recorrente em cartão nasce realizada', async () => {
    const model = await rec.createRecurring({ description: 'Streaming', amount: 4000, dayOfMonth: 1, startMonth: currentMonthISO(), accountId: card }, userId)
    const occ = await db.select().from(transactions).where(eq(transactions.recurringId, model.id))
    expect(occ.length).toBe(2)
    expect(occ.every((o) => o.paid)).toBe(true)
  })

  it('regras: aplicam a existentes e sugerem na importação', async () => {
    const t = await tx.createTransaction({ date: today, description: 'UBER *TRIP 123', amount: 2500, categoryId: null, paymentMethod: 'credito' }, userId, { source: 'telegram', needsReview: true, allowUncategorized: true })
    expect(t.source).toBe('telegram')
    await rules.createRule({ matchText: 'uber', categoryId: catTransport, accountId: card }, userId)
    // mesmo texto (com outra caixa) atualiza em vez de duplicar
    await rules.createRule({ matchText: 'UBER', categoryId: catTransport, accountId: card }, userId)
    expect((await rules.listRules(userId)).length).toBe(1)

    const changed = await rules.applyRulesToExisting(userId)
    expect(changed).toBeGreaterThanOrEqual(1)
    const [after] = await db.select().from(transactions).where(eq(transactions.id, t.id))
    expect(after.categoryId).toBe(catTransport)
    expect(after.accountId).toBe(card)

    const sug = await suggestCategories(['Uber *Trip 999'], userId)
    expect(sug['uber *trip 999']).toBe(catTransport)
  })

  it('caixa para revisar: lista, conta e revisa em lote', async () => {
    const a = await tx.createTransaction({ date: today, description: 'Padaria', amount: 1200, categoryId: null }, userId, { source: 'telegram', needsReview: true, allowUncategorized: true })
    const b = await tx.createTransaction({ date: today, description: 'Café', amount: 800, categoryId: catFood }, userId, { source: 'telegram', needsReview: true, allowUncategorized: true })
    const list = await tx.listForReview(userId)
    const ids = list.transactions.map((t) => t.id)
    expect(ids).toContain(a.id)
    expect(ids).toContain(b.id)
    expect(await tx.countForReview(userId)).toBe(list.count)

    await tx.reviewTransactions({ ids: [a.id, b.id], categoryId: catFood }, userId)
    const after = await tx.listForReview(userId)
    expect(after.transactions.map((t) => t.id)).not.toContain(a.id)
    expect(after.transactions.map((t) => t.id)).not.toContain(b.id)
  })

  it('fatura: status, pagamento parcial e total, linha do tempo', async () => {
    // Fatura fechada mais recente: a anterior à aberta
    const open = inv.openInvoiceMonth(3, 10, today)
    const closedMonth = shift(open, -1)
    const before = await inv.getInvoice(card, closedMonth, userId)
    // compra dentro do ciclo da fatura fechada
    const [y, m] = before.closingDate.split('-')
    await tx.createTransaction({ date: `${y}-${m}-02`, description: 'Restaurante', amount: 30000, categoryId: catFood, accountId: card }, userId)
    const invoice = await inv.getInvoice(card, closedMonth, userId)
    expect(invoice.total).toBe(before.total + 30000)
    expect(['fechada', 'vencida']).toContain(invoice.status)

    const partial = await inv.payInvoice(card, { month: closedMonth, fromAccountId: checking, amount: 10000 }, userId)
    expect(partial.paidAmount).toBe(10000)
    expect(partial.remaining).toBe(invoice.total - 10000)

    const unpaidList = await inv.listUnpaidInvoices(userId, addDays(40))
    expect(unpaidList.some((i) => i.referenceMonth === closedMonth)).toBe(true)

    const full = await inv.payInvoice(card, { month: closedMonth, fromAccountId: checking }, userId)
    expect(full.status).toBe('paga')
    expect(full.remaining).toBe(0)

    const overview = await inv.listInvoices(card, userId, 3)
    expect(overview.openMonth).toBe(open)
    expect(overview.invoices.length).toBe(4)
    expect(overview.available).toBe(500000 - overview.usage)

    await expect(inv.payInvoice(card, { month: closedMonth, fromAccountId: checking }, userId)).rejects.toMatchObject({ code: 'NOTHING_TO_PAY' })
  })
})
