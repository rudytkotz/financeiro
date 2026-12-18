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
  const { eq } = await import('drizzle-orm')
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

  it('8: orçamento herdado, sobra acumulada, sugestão e teto geral', async () => {
    const budget = await import('./budgetService.js')
    const m0 = shiftMonthISO(month, -2)
    const m1 = shiftMonthISO(month, -1)
    const [cat] = await db.insert(categories).values({ name: `Lazer ${randomUUID().slice(0, 4)}`, userId }).returning()
    await tx.createTransaction({ date: `${m0}-10`, description: 'Cinema', amount: 6000, categoryId: cat.id, accountId: checking, paymentMethod: 'debito' }, userId)
    await tx.createTransaction({ date: `${m1}-10`, description: 'Show', amount: 9000, categoryId: cat.id, accountId: checking, paymentMethod: 'debito' }, userId)
    await budget.setBudget(cat.id, m0, 10000, userId, true)
    const sum = await budget.getBudgets(month, userId)
    const row = sum.rows.find((r) => r.categoryId === cat.id)!
    expect(row.amount).toBe(10000)
    expect(row.inheritedFrom).toBe(m0)
    // m0 sobra 4000; m1: 10000 + 4000 − 9000 = 5000
    expect(row.carryOver).toBe(5000)
    expect(row.available).toBe(15000)
    expect(row.suggested).toBe(5000) // (6000 + 9000 + 0) / 3 = 5000
    // Mesmo valor do mês anterior não cria linha nova
    await budget.setBudget(cat.id, month, 10000, userId, true)
    expect((await budget.getBudgets(month, userId)).rows.find((r) => r.categoryId === cat.id)!.id).toBeNull()
    // Teto geral vale para os meses seguintes
    await budget.setBudgetCap(m1, 300000, userId)
    const s2 = await budget.getBudgets(month, userId)
    expect(s2.cap).toBe(300000)
    expect(s2.capInheritedFrom).toBe(m1)
  })

  it('9: renda mensal vira recorrente de receita e entra no painel uma vez só', async () => {
    const inc = await import('./incomeService.js')
    const { getDashboard } = await import('./dashboardService.js')
    const [u] = await db.insert(users).values({ username: `i_${randomUUID().slice(0, 8)}`, passwordHash: 'x' }).returning()
    const [acc] = await db.insert(accounts).values({ name: 'Conta', type: 'corrente', userId: u.id }).returning()
    const first = await inc.setIncome(month, 400000, u.id, acc.id)
    expect(first.amount).toBe(400000)
    const again = await inc.setIncome(month, 450000, u.id)
    expect(again.id).toBe(first.id)
    expect((await inc.getIncome(month, u.id))?.amount).toBe(450000)
    expect(await inc.getIncome(shiftMonthISO(month, -1), u.id)).toBeNull()
    const dash = await getDashboard(month, u.id)
    expect(dash.incomeAmount).toBe(450000)
    // A ocorrência do mês foi gerada como receita e é a única renda contada
    expect(dash.totalIncome).toBe(450000)
  })

  it('10: subcategorias somam na mãe e filtram junto; receita separada', async () => {
    const cat = await import('./categoryService.js')
    const { getDashboard } = await import('./dashboardService.js')
    const casa = await cat.createCategory(`Casa ${randomUUID().slice(0, 4)}`, userId)
    const luz = await cat.createCategory(`Luz ${randomUUID().slice(0, 4)}`, userId, null, { parentId: casa.id })
    expect(luz.parentId).toBe(casa.id)
    await expect(cat.createCategory(`Neta ${randomUUID().slice(0, 4)}`, userId, null, { parentId: luz.id })).rejects.toMatchObject({ statusCode: 422 })
    await expect(cat.renameCategory(casa.id, casa.name, userId, undefined, { parentId: catFood })).rejects.toMatchObject({ statusCode: 422 })
    const bonus = await cat.createCategory(`Bônus ${randomUUID().slice(0, 4)}`, userId, null, { kind: 'receita' })
    expect(bonus.kind).toBe('receita')
    const d = `${month}-02`
    await tx.createTransaction({ date: d, description: 'Conta de luz', amount: 15000, categoryId: luz.id, accountId: checking, paymentMethod: 'pix' }, userId)
    await tx.createTransaction({ date: d, description: 'Faxina', amount: 10000, categoryId: casa.id, accountId: checking, paymentMethod: 'pix' }, userId)
    const dash = await getDashboard(month, userId)
    const row = dash.expensesByCategory.find((c) => c.categoryId === casa.id)!
    expect(row.amount).toBe(25000)
    expect(row.children?.map((c) => c.categoryId)).toEqual([luz.id])
    const list = await tx.listTransactions({ month, categoryId: casa.id }, userId)
    const items = Array.isArray(list) ? list : (list as { transactions: unknown[] }).transactions
    expect(items.length).toBe(2)
  })

  it('11: aporte em meta ligada a conta vira transferência', async () => {
    const goalsSvc = await import('./goalService.js')
    const { listAccounts } = await import('./accountService.js')
    const [savings] = await db.insert(accounts).values({ name: 'Reserva', type: 'poupanca', userId }).returning()
    const goal = await goalsSvc.createGoal({ name: 'Viagem', targetAmount: 1000000, targetDate: addDaysISO(today, 300), accountId: savings.id }, userId)
    const before = (await listAccounts(userId)).find((a) => a.id === checking)!.currentBalance
    const after = await goalsSvc.addContribution(goal.id, { amount: 20000, date: today, fromAccountId: checking }, userId)
    expect(after.currentAmount).toBe(20000)
    expect(after.monthlyNeeded).toBeGreaterThan(0)
    const now = (await listAccounts(userId)).find((a) => a.id === checking)!.currentBalance
    expect(before - now).toBe(20000)
  })

  it('12: dívida gera parcelas a pagar, anda ao pagar e aceita amortização extra', async () => {
    const debt = await import('./debtService.js')
    const first = `${month}-10`
    const d = await debt.createDebt({ name: 'Carro', kind: 'financiamento', principal: 2_400_000, monthlyRate: 1.5, installments: 24, firstDueDate: first, accountId: checking }, userId)
    expect(d.balance).toBe(2_400_000)
    expect(d.nextPayment?.number).toBe(1)
    const bills = await tx.listBills(userId, 60)
    const parc = [...bills.overdue, ...bills.upcoming].filter((t) => t.description.startsWith('Carro'))
    expect(parc.length).toBeGreaterThanOrEqual(1)
    await tx.payTransaction(parc[0].id, {}, userId)
    const after1 = (await debt.listDebts(userId)).find((x) => x.id === d.id)!
    expect(after1.paidCount).toBe(1)
    expect(after1.balance).toBeLessThan(2_400_000)
    const sim = await debt.simulatePrepayment(d.id, 500_000, 'prazo', userId)
    expect(sim.interestSaved).toBeGreaterThan(0)
    expect(sim.installmentsSaved).toBeGreaterThan(0)
    const after2 = await debt.addPrepayment(d.id, { amount: 500_000, mode: 'prazo' }, userId)
    expect(after2.balance).toBe(after1.balance - 500_000)
    expect(after2.totalInstallments).toBeLessThan(24)
    const { getNetWorthEvolution } = await import('./analyticsService.js')
    const nw = await getNetWorthEvolution(userId, 1)
    expect(nw[0].debts).toBe(after2.balance)
  })

  it('13: conferir saldo cria ajuste que não entra em gastos', async () => {
    const { listAccounts, reconcileAccount } = await import('./accountService.js')
    const { getDashboard } = await import('./dashboardService.js')
    const before = (await listAccounts(userId)).find((a) => a.id === checking)!.currentBalance
    const spentBefore = (await getDashboard(month, userId)).totalExpenses
    const r = await reconcileAccount(checking, before - 1234, userId)
    expect(r.adjustment).toBe(-1234)
    expect(r.account.currentBalance).toBe(before - 1234)
    expect(r.account.reconciledAt).toBe(today)
    expect((await getDashboard(month, userId)).totalExpenses).toBe(spentBefore)
    const again = await reconcileAccount(checking, before - 1234, userId)
    expect(again.adjustment).toBe(0)
  })

  it('15: análises do mês (fluxo, ano contra ano, tags, dia da semana, maiores gastos)', async () => {
    const { getInsights } = await import('./insightsService.js')
    await tx.createTransaction({ date: `${month}-03`, description: 'Hotel', amount: 80000, categoryId: catFood, accountId: checking, paymentMethod: 'pix', tags: 'viagem, férias' }, userId)
    await tx.createTransaction({ date: `${shiftMonthISO(month, -12)}-03`, description: 'Antigo', amount: 10000, categoryId: catFood, accountId: checking, paymentMethod: 'pix' }, userId)
    const r = await getInsights(month, userId)
    expect(r.flow.totalIncome).toBeGreaterThan(0)
    expect(r.flow.saved).toBe(r.flow.totalIncome - r.flow.totalExpenses)
    expect(r.tags.find((t) => t.tag === 'viagem')?.amount).toBe(80000)
    expect(r.yearOverYear.totalPrevious).toBeGreaterThanOrEqual(10000)
    expect(r.weekdays).toHaveLength(7)
    expect(r.topExpenses[0].amount).toBeGreaterThanOrEqual(80000)
  })

  it('17: compartilhar finanças (ver só lê, editar escreve)', async () => {
    const share = await import('./shareService.js')
    const [owner] = await db.select().from(users).where(eq(users.id, userId))
    const [member] = await db.insert(users).values({ username: `m_${randomUUID().slice(0, 8)}`, passwordHash: 'x' }).returning()
    await expect(share.createShare(userId, 'nao_existe_xyz', 'ver')).rejects.toMatchObject({ statusCode: 404 })
    const s1 = await share.createShare(userId, member.username.toUpperCase(), 'ver')
    expect(s1.memberId).toBe(member.id)
    const req = (method: string) => ({ method, url: '/api/transactions', user: { id: member.id, username: member.username, isAdmin: false } }) as never as import('fastify').FastifyRequest
    const get = req('GET')
    expect(await share.applySharedAccess(get, userId)).toBeNull()
    expect((get.user as { id: string }).id).toBe(userId)
    expect(await share.applySharedAccess(req('POST'), userId)).toMatchObject({ status: 403, code: 'READ_ONLY' })
    await share.updateShare(s1.id, userId, 'editar')
    expect(await share.applySharedAccess(req('POST'), userId)).toBeNull()
    const lists = await share.listShares(member.id)
    expect(lists.received[0].ownerUsername).toBe(owner.username)
    await share.deleteShare(s1.id, member.id)
    expect(await share.applySharedAccess(req('GET'), userId)).toMatchObject({ status: 403 })
  })

  it('18: trocar senha invalida tokens antigos', async () => {
    const sec = await import('./securityService.js')
    const bcrypt = (await import('bcryptjs')).default
    const [u] = await db.insert(users).values({ username: `s_${randomUUID().slice(0, 8)}`, passwordHash: await bcrypt.hash('antiga123', 4) }).returning()
    expect(await sec.currentTokenVersion(u.id)).toBe(0)
    await expect(sec.changePassword(u.id, 'errada', 'novasenha123')).rejects.toMatchObject({ statusCode: 401 })
    await expect(sec.changePassword(u.id, 'antiga123', 'curta')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' })
    expect(await sec.changePassword(u.id, 'antiga123', 'novasenha123')).toBe(1)
    expect(await sec.currentTokenVersion(u.id)).toBe(1)
    const { challengeId, code } = sec.createChallenge(u.id)
    expect(() => sec.verifyChallenge(challengeId, '000000' === code ? '111111' : '000000')).toThrow()
    expect(sec.verifyChallenge(challengeId, code)).toBe(u.id)
    await sec.recordLogin(u.id, true, '1.2.3.4', 'teste')
    expect((await sec.getSecurityInfo(u.id)).logins).toHaveLength(1)
  })

  it('20: backup e restauração devolvem os mesmos dados', async () => {
    const data = await import('./userDataService.js')
    const { listAccounts } = await import('./accountService.js')
    const before = await listAccounts(userId)
    const backup = JSON.parse(JSON.stringify(await data.exportUserData(userId, 'x')))
    const txCount = backup.data.transactions.length
    expect(txCount).toBeGreaterThan(0)
    await tx.createTransaction({ date: today, description: 'Depois do backup', amount: 999, categoryId: catFood, accountId: checking, paymentMethod: 'pix' }, userId)
    const counts = await data.restoreUserData(userId, backup)
    expect(counts.transactions).toBe(txCount)
    const after = await listAccounts(userId)
    expect(after.map((a) => [a.id, a.currentBalance])).toEqual(before.map((a) => [a.id, a.currentBalance]))
    await expect(data.restoreUserData(randomUUID(), backup)).rejects.toMatchObject({ code: 'OTHER_USER' })
  })

  it('21: Tesouro pelo preço oficial, desdobramento, prejuízo acumulado e alerta de preço', async () => {
    const { investments: invT, priceAlerts } = await import('../db/schema.js')
    const inv = await import('./investmentService.js')
    const tesouro = await import('./tesouroService.js')
    const adv = await import('./investmentAdvancedService.js')
    const alerts = await import('./priceAlertService.js')

    tesouro.__setBondPricesForTest(new Map([[tesouro.bondKey('Tesouro IPCA+', '2035-05-15'), {
      bondType: 'Tesouro IPCA+', maturityDate: '2035-05-15', baseDate: '2026-12-17',
      buyRate: 7, sellRate: 7.1, buyPrice: 2150, sellPrice: 2125, basePrice: 2123.45,
    }]]))
    const rf = await inv.createRfInvestment({
      name: 'IPCA 2035', assetClass: 'tesouro', investedAmount: 400000, applicationDate: '2026-01-10',
      maturityDate: '2035-05-15', rateType: 'ipca_mais', rateValue: 700, bondType: 'Tesouro IPCA+', bondQuantity: 2,
    }, userId)
    const pos = (await inv.getRfPositions(userId)).find((p) => p.investment.id === rf.id)!
    expect(pos.priceSource).toBe('tesouro')
    expect(pos.currentValue).toBe(424690)
    tesouro.__setBondPricesForTest(null)

    const rv = await inv.createRvInvestment({ ticker: 'TEST3', name: 'Teste', assetClass: 'acao' }, userId)
    await inv.addTransaction(rv.id, { operation: 'compra', quantity: 100, unitPrice: 5000, date: '2025-03-01' }, userId)
    await inv.addTransaction(rv.id, { operation: 'desdobramento', quantity: 2, unitPrice: 0, date: '2025-04-01' }, userId)
    // vende 200 a R$ 20 (PM depois do desdobramento = R$ 25): prejuízo de R$ 1.000, vendas acima de 20 mil? não: 4 mil
    await inv.addTransaction(rv.id, { operation: 'venda', quantity: 160, unitPrice: 2000, date: '2025-05-10' }, userId)
    await expect(inv.addTransaction(rv.id, { operation: 'venda', quantity: 41, unitPrice: 2000, date: '2025-06-01' }, userId)).rejects.toMatchObject({ code: 'INSUFFICIENT_POSITION' })
    const r2025 = await adv.getTaxReport(userId, 2025)
    expect(r2025.rows[0].profit).toBe(-80000)
    expect(r2025.carryForward.comum).toBe(80000)
    const r2026 = await adv.getTaxReport(userId, 2026)
    expect(r2026.carryForward.comum).toBe(80000)

    const created = await alerts.createPriceAlert(userId, { investmentId: rv.id, direction: 'acima', targetPrice: 3000 })
    const sent: string[] = []
    const send = async (_u: string, text: string) => { sent.push(text); return true }
    expect(await alerts.checkPriceAlerts(send, new Map([[rv.id, 2900]]))).toBe(0)
    expect(await alerts.checkPriceAlerts(send, new Map([[rv.id, 3100]]))).toBe(1)
    expect(await alerts.checkPriceAlerts(send, new Map([[rv.id, 3200]]))).toBe(0)
    expect(sent[0]).toContain('TEST3')
    const [row] = await db.select().from(priceAlerts).where(eq(priceAlerts.id, created.id))
    expect(row.active).toBe(false)
    await alerts.setPriceAlertActive(userId, created.id, true)
    await expect(alerts.createPriceAlert(userId, { investmentId: rf.id, direction: 'acima', targetPrice: 1 })).rejects.toMatchObject({ code: 'INVALID_TYPE' })
    void invT
  })

  it('22: Pluggy — vincula banco, importa sem duplicar e ignora pagamento de fatura', async () => {
    const pl = await import('./pluggyService.js')
    const { transactions: txT } = await import('../db/schema.js')
    const { and: andOp } = await import('drizzle-orm')
    const [u] = await db.insert(users).values({ username: `p_${randomUUID().slice(0, 8)}`, passwordHash: 'x' }).returning()
    const [bank] = await db.insert(accounts).values({ name: 'Banco', type: 'corrente', initialBalance: 0, userId: u.id }).returning()
    const [card] = await db.insert(accounts).values({ name: 'Cartão', type: 'cartao', initialBalance: 0, closingDay: 3, dueDay: 10, userId: u.id }).returning()
    process.env.PLUGGY_CLIENT_ID = 'cid'
    process.env.PLUGGY_CLIENT_SECRET = 'sec'
    process.env.PLUGGY_USERNAME = 'outra-pessoa'
    expect((await pl.getPluggyStatus(u.id)).enabled).toBe(false)
    process.env.PLUGGY_USERNAME = u.username.toUpperCase()

    const itemId = '9a1b2c3d-1111-2222-3333-444455556666'
    const calls: string[] = []
    pl.__setPluggyFetch(async (url) => {
      calls.push(url)
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
      if (url.endsWith('/auth')) return ok({ apiKey: 'k' })
      if (url.includes('/accounts?')) return ok({ results: [
        { id: 'acc-bank', name: 'Conta', type: 'BANK', subtype: 'CHECKING_ACCOUNT' },
        { id: 'acc-card', name: 'Black', type: 'CREDIT', subtype: 'CREDIT_CARD' },
      ] })
      if (url.includes('accountId=acc-bank')) return ok({ results: [
        { id: 't1', date: '2026-12-10T03:00:00.000Z', description: 'PIX ENVIADO Mercado', type: 'DEBIT', amount: -52.3 },
        { id: 't2', date: '2026-12-05T03:00:00.000Z', description: 'Salario', type: 'CREDIT', amount: 5000 },
        { id: 't3', date: '2026-12-11T03:00:00.000Z', description: 'Pagamento de fatura', type: 'DEBIT', amount: -800 },
      ], next: null })
      if (url.includes('accountId=acc-card')) return ok({ results: [
        { id: 'c1', date: '2026-12-08T03:00:00.000Z', description: 'Uber trip', type: 'DEBIT', amount: 23.9 },
        { id: 'c2', date: '2026-12-09T03:00:00.000Z', description: 'Estorno loja', type: 'CREDIT', amount: -10 },
        { id: 'c3', date: '2026-12-11T03:00:00.000Z', description: 'Pagamento recebido', type: 'CREDIT', amount: -800 },
        { id: 'c4', date: '2026-12-12T03:00:00.000Z', description: 'Pendente', type: 'DEBIT', amount: 5, status: 'PENDING' },
      ], next: null })
      return { ok: false, status: 404, json: async () => ({}) }
    })

    const linked = await pl.linkPluggyItem(u.id, itemId)
    expect(linked).toHaveLength(2)
    const bankRow = linked.find((a) => a.type === 'BANK')!
    const cardRow = linked.find((a) => a.type === 'CREDIT')!
    await expect(pl.mapPluggyAccount(u.id, bankRow.id, card.id)).rejects.toMatchObject({ code: 'TYPE_MISMATCH' })
    await pl.mapPluggyAccount(u.id, bankRow.id, bank.id)
    await pl.mapPluggyAccount(u.id, cardRow.id, card.id)

    const r1 = await pl.syncPluggyForUser(u.id)
    expect(r1.errors).toEqual([])
    expect(r1.created).toBe(4)
    const r2 = await pl.syncPluggyForUser(u.id)
    expect(r2.created).toBe(0)
    const rows = await db.select().from(txT).where(andOp(eq(txT.userId, u.id)))
    const byExt = new Map(rows.map((r) => [r.externalId, r]))
    expect(byExt.get('pluggy:t1')).toMatchObject({ amount: 5230, kind: 'despesa', paymentMethod: 'pix', date: '2026-12-10', source: 'pluggy', needsReview: true, accountId: bank.id })
    expect(byExt.get('pluggy:t2')).toMatchObject({ amount: 500000, kind: 'receita' })
    expect(byExt.get('pluggy:c1')).toMatchObject({ amount: 2390, accountId: card.id, paymentMethod: 'credito' })
    expect(byExt.get('pluggy:c2')).toMatchObject({ amount: -1000 })
    expect(byExt.has('pluggy:t3')).toBe(false)
    expect(byExt.has('pluggy:c3')).toBe(false)
    expect(byExt.has('pluggy:c4')).toBe(false)
    expect(calls.filter((c) => c.endsWith('/auth'))).toHaveLength(1)
    pl.__setPluggyFetch(null)
    delete process.env.PLUGGY_CLIENT_ID; delete process.env.PLUGGY_CLIENT_SECRET; delete process.env.PLUGGY_USERNAME
  })
})
