/**
 * Dívidas, empréstimos e financiamentos.
 *
 * Cada dívida guarda os termos (valor, taxa ao mês, parcelas, Price/SAC) e as
 * amortizações extras. A tabela de parcelas é calculada (lib/amortization).
 * As parcelas do mês atual e do próximo viram lançamentos "a pagar" ligados à
 * dívida (como as recorrentes); ao marcar como paga, o saldo devedor anda.
 */
import { and, eq, isNull, inArray, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { debts, transactions } from '../db/schema.js'
import type { InferSelectModel } from 'drizzle-orm'
import { makeError } from '../lib/errors.js'
import { assertAccountOwnership, assertCategoryOwnership } from '../lib/ownership.js'
import { buildSchedule, summarize, type Prepayment, type PrepaymentMode, type ScheduleRow } from '../lib/amortization.js'
import { todayISO, currentMonthISO, shiftMonthISO } from '../lib/dates.js'

type DebtRow = InferSelectModel<typeof debts>

export interface DebtSummary {
  id: string
  name: string
  kind: string
  principal: number
  monthlyRate: number
  installments: number
  system: 'price' | 'sac'
  firstDueDate: string
  paidBefore: number
  accountId: string | null
  categoryId: string | null
  archived: boolean
  prepayments: DebtRow['prepayments']
  paidCount: number           // parcelas pagas
  totalInstallments: number   // parcelas no plano atual (muda com amortizações)
  balance: number             // saldo devedor hoje
  nextPayment: { number: number; dueDate: string; amount: number } | null
  remainingInterest: number   // juros que ainda serão pagos
  totalPaid: number           // quanto o plano custa no total
  totalInterest: number
  endDate: string | null      // vencimento da última parcela
}

export interface CreateDebtData {
  name: string
  kind?: 'financiamento' | 'emprestimo' | 'outro'
  principal: number
  monthlyRate: number
  installments: number
  system?: 'price' | 'sac'
  firstDueDate: string
  paidBefore?: number
  accountId?: string | null
  categoryId?: string | null
}

export type UpdateDebtData = Partial<CreateDebtData> & { archived?: boolean }

/** Vencimento da parcela n (1..): mesmo dia do 1º vencimento, n−1 meses depois. */
export function dueDateFor(firstDueDate: string, n: number): string {
  const ym = shiftMonthISO(firstDueDate.slice(0, 7), n - 1)
  const [y, m] = ym.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  const day = Math.min(Number(firstDueDate.slice(8, 10)), last)
  return `${ym}-${String(day).padStart(2, '0')}`
}

function termsOf(d: DebtRow) {
  return {
    principal: d.principal,
    monthlyRate: Number(d.monthlyRate),
    installments: d.installments,
    system: (d.system === 'sac' ? 'sac' : 'price') as 'price' | 'sac',
  }
}

export function scheduleOf(d: DebtRow): ScheduleRow[] {
  const pre: Prepayment[] = (d.prepayments ?? []).map((p) => ({ afterInstallment: p.afterInstallment, amount: p.amount, mode: p.mode }))
  return buildSchedule(termsOf(d), pre)
}

async function paidCounts(userId: string, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({ debtId: transactions.debtId, n: sql<string>`COUNT(*)` })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      inArray(transactions.debtId, ids),
      eq(transactions.paid, true),
      isNull(transactions.deletedAt),
      sql`${transactions.debtInstallment} IS NOT NULL`,
    ))
    .groupBy(transactions.debtId)
  return new Map(rows.map((r) => [r.debtId!, Number(r.n)]))
}

function summarizeDebt(d: DebtRow, paidLinked: number): DebtSummary {
  const rows = scheduleOf(d)
  const paidCount = Math.min(d.paidBefore + paidLinked, rows.length)
  // Saldo depois da última parcela paga, já descontadas as amortizações feitas depois dela
  const extra = (d.prepayments ?? []).filter((p) => p.afterInstallment === paidCount).reduce((acc, p) => acc + p.amount, 0)
  const balance = (paidCount === 0 ? d.principal : rows[paidCount - 1]?.balance ?? 0) - extra
  const next = rows[paidCount]
  const sum = summarize(rows)
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    principal: d.principal,
    monthlyRate: Number(d.monthlyRate),
    installments: d.installments,
    system: d.system === 'sac' ? 'sac' : 'price',
    firstDueDate: d.firstDueDate,
    paidBefore: d.paidBefore,
    accountId: d.accountId,
    categoryId: d.categoryId,
    archived: d.archived,
    prepayments: d.prepayments ?? [],
    paidCount,
    totalInstallments: rows.length,
    balance: Math.max(balance, 0),
    nextPayment: next ? { number: next.number, dueDate: dueDateFor(d.firstDueDate, next.number), amount: next.payment } : null,
    remainingInterest: rows.slice(paidCount).reduce((s, r) => s + r.interest, 0),
    totalPaid: sum.totalPaid,
    totalInterest: sum.totalInterest,
    endDate: rows.length > 0 ? dueDateFor(d.firstDueDate, rows[rows.length - 1].number) : null,
  }
}

async function getRow(id: string, userId: string): Promise<DebtRow> {
  const [d] = await db.select().from(debts).where(and(eq(debts.id, id), eq(debts.userId, userId))).limit(1)
  if (!d) throw makeError(404, 'NOT_FOUND', 'Dívida não encontrada.')
  return d
}

export async function listDebts(userId: string): Promise<DebtSummary[]> {
  const rows = await db.select().from(debts).where(eq(debts.userId, userId)).orderBy(debts.createdAt)
  const counts = await paidCounts(userId, rows.map((r) => r.id))
  return rows.map((r) => summarizeDebt(r, counts.get(r.id) ?? 0))
}

export async function getDebt(id: string, userId: string): Promise<DebtSummary & { schedule: (ScheduleRow & { dueDate: string; paid: boolean })[] }> {
  const d = await getRow(id, userId)
  const counts = await paidCounts(userId, [id])
  const summary = summarizeDebt(d, counts.get(id) ?? 0)
  const schedule = scheduleOf(d).map((r) => ({ ...r, dueDate: dueDateFor(d.firstDueDate, r.number), paid: r.number <= summary.paidCount }))
  return { ...summary, schedule }
}

function validate(data: Partial<CreateDebtData>) {
  if (data.name !== undefined && !data.name.trim()) throw makeError(422, 'VALIDATION_ERROR', 'O nome é obrigatório.')
  if (data.principal !== undefined && (!Number.isInteger(data.principal) || data.principal <= 0)) throw makeError(422, 'VALIDATION_ERROR', 'O valor deve ser maior que zero.')
  if (data.monthlyRate !== undefined && (data.monthlyRate < 0 || data.monthlyRate > 30)) throw makeError(422, 'VALIDATION_ERROR', 'Taxa ao mês inválida (0 a 30%).')
  if (data.installments !== undefined && (!Number.isInteger(data.installments) || data.installments < 1 || data.installments > 600)) throw makeError(422, 'VALIDATION_ERROR', 'Número de parcelas inválido (1 a 600).')
  if (data.paidBefore !== undefined && data.installments !== undefined && data.paidBefore >= data.installments) throw makeError(422, 'VALIDATION_ERROR', 'Parcelas já pagas devem ser menos que o total.')
}

export async function createDebt(data: CreateDebtData, userId: string): Promise<DebtSummary> {
  validate(data)
  await assertAccountOwnership(data.accountId, userId)
  await assertCategoryOwnership(data.categoryId, userId)
  const [created] = await db.insert(debts).values({
    name: data.name.trim(),
    kind: data.kind ?? 'emprestimo',
    principal: data.principal,
    monthlyRate: String(data.monthlyRate),
    installments: data.installments,
    system: data.system ?? 'price',
    firstDueDate: data.firstDueDate,
    paidBefore: data.paidBefore ?? 0,
    accountId: data.accountId ?? null,
    categoryId: data.categoryId ?? null,
    userId,
  }).returning()
  await materializeDebtInstallments(userId)
  return (await listDebts(userId)).find((x) => x.id === created.id)!
}

/** Apaga as parcelas ainda não pagas (para regerar com valores novos). */
async function clearPending(debtId: string, userId: string): Promise<void> {
  await db.delete(transactions).where(and(
    eq(transactions.debtId, debtId),
    eq(transactions.userId, userId),
    eq(transactions.paid, false),
    sql`${transactions.debtInstallment} IS NOT NULL`,
  ))
}

export async function updateDebt(id: string, data: UpdateDebtData, userId: string): Promise<DebtSummary> {
  const current = await getRow(id, userId)
  validate({ ...data, installments: data.installments ?? current.installments, paidBefore: data.paidBefore ?? current.paidBefore })
  if (data.accountId !== undefined) await assertAccountOwnership(data.accountId, userId)
  if (data.categoryId !== undefined) await assertCategoryOwnership(data.categoryId, userId)
  const updates: Record<string, unknown> = {}
  for (const k of ['kind', 'principal', 'installments', 'system', 'firstDueDate', 'paidBefore', 'accountId', 'categoryId', 'archived'] as const) {
    if (data[k] !== undefined) updates[k] = data[k]
  }
  if (data.name !== undefined) updates.name = data.name.trim()
  if (data.monthlyRate !== undefined) updates.monthlyRate = String(data.monthlyRate)
  await db.update(debts).set(updates).where(and(eq(debts.id, id), eq(debts.userId, userId)))
  await clearPending(id, userId)
  await materializeDebtInstallments(userId)
  return (await listDebts(userId)).find((x) => x.id === id)!
}

export async function deleteDebt(id: string, userId: string): Promise<void> {
  await getRow(id, userId)
  await clearPending(id, userId)
  await db.delete(debts).where(and(eq(debts.id, id), eq(debts.userId, userId)))
}

/** Gera as parcelas que vencem até o fim do mês que vem como lançamentos a pagar. */
export async function materializeDebtInstallments(userId: string): Promise<number> {
  const rows = await db.select().from(debts).where(and(eq(debts.userId, userId), eq(debts.archived, false)))
  if (rows.length === 0) return 0
  const limitMonth = shiftMonthISO(currentMonthISO(), 1)
  const existing = await db
    .select({ debtId: transactions.debtId, n: transactions.debtInstallment })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), inArray(transactions.debtId, rows.map((r) => r.id)), isNull(transactions.deletedAt)))
  const have = new Set(existing.map((e) => `${e.debtId}:${e.n}`))
  const values: (typeof transactions.$inferInsert)[] = []
  for (const d of rows) {
    const schedule = scheduleOf(d)
    for (const r of schedule) {
      if (r.number <= d.paidBefore) continue
      const due = dueDateFor(d.firstDueDate, r.number)
      if (due.slice(0, 7) > limitMonth) break
      if (have.has(`${d.id}:${r.number}`)) continue
      values.push({
        date: due,
        description: `${d.name} (${r.number}/${schedule.length})`.slice(0, 255),
        amount: r.payment,
        kind: 'despesa',
        categoryId: d.categoryId,
        accountId: d.accountId,
        paymentMethod: 'outros',
        source: 'manual',
        referenceMonth: due.slice(0, 7),
        debtId: d.id,
        debtInstallment: r.number,
        paid: false,
        userId,
      })
    }
  }
  if (values.length > 0) await db.insert(transactions).values(values)
  return values.length
}

export async function materializeDebtsForAllUsers(): Promise<number> {
  const users = await db.selectDistinct({ userId: debts.userId }).from(debts).where(eq(debts.archived, false))
  let total = 0
  for (const u of users) total += await materializeDebtInstallments(u.userId)
  return total
}

export interface PrepaymentSimulation {
  before: { installments: number; totalInterest: number; nextPayment: number | null }
  after: { installments: number; totalInterest: number; nextPayment: number | null }
  interestSaved: number
  installmentsSaved: number
}

function simulateWith(d: DebtRow, paidCount: number, amount: number, mode: PrepaymentMode) {
  const before = scheduleOf(d)
  const withPre: DebtRow = { ...d, prepayments: [...(d.prepayments ?? []), { afterInstallment: paidCount, amount, mode, date: todayISO() }] }
  const after = scheduleOf(withPre)
  const remaining = (rows: ScheduleRow[]) => ({
    installments: rows.length - paidCount,
    totalInterest: rows.slice(paidCount).reduce((s, r) => s + r.interest, 0),
    nextPayment: rows[paidCount]?.payment ?? null,
  })
  const b = remaining(before)
  const a = remaining(after)
  return { withPre, result: { before: b, after: a, interestSaved: b.totalInterest - a.totalInterest, installmentsSaved: b.installments - a.installments } }
}

/** Quanto economiza antecipando `amount` hoje (sem gravar nada). */
export async function simulatePrepayment(id: string, amount: number, mode: PrepaymentMode, userId: string): Promise<PrepaymentSimulation> {
  if (!Number.isInteger(amount) || amount <= 0) throw makeError(422, 'VALIDATION_ERROR', 'Informe um valor maior que zero.')
  const d = await getRow(id, userId)
  const s = summarizeDebt(d, (await paidCounts(userId, [id])).get(id) ?? 0)
  return simulateWith(d, s.paidCount, Math.min(amount, s.balance), mode).result
}

/**
 * Amortização extra: registra a saída de dinheiro (despesa paga) e recalcula
 * as parcelas restantes, reduzindo o prazo ou o valor da parcela.
 */
export async function addPrepayment(
  id: string,
  data: { amount: number; mode: PrepaymentMode; date?: string; fromAccountId?: string | null },
  userId: string,
): Promise<DebtSummary> {
  if (!Number.isInteger(data.amount) || data.amount <= 0) throw makeError(422, 'VALIDATION_ERROR', 'Informe um valor maior que zero.')
  const d = await getRow(id, userId)
  const s = summarizeDebt(d, (await paidCounts(userId, [id])).get(id) ?? 0)
  if (s.balance <= 0) throw makeError(422, 'NOTHING_TO_PAY', 'Esta dívida já está quitada.')
  const amount = Math.min(data.amount, s.balance)
  const date = data.date ?? todayISO()
  const accountId = data.fromAccountId ?? d.accountId
  await assertAccountOwnership(accountId, userId)
  const { withPre } = simulateWith(d, s.paidCount, amount, data.mode)
  await db.update(debts).set({ prepayments: withPre.prepayments }).where(eq(debts.id, id))
  await db.insert(transactions).values({
    date,
    description: `Amortização extra: ${d.name}`.slice(0, 255),
    amount,
    kind: 'despesa',
    categoryId: d.categoryId,
    accountId,
    paymentMethod: 'outros',
    source: 'manual',
    referenceMonth: date.slice(0, 7),
    debtId: d.id,
    debtInstallment: null,
    paid: true,
    paidAt: date,
    userId,
  })
  await clearPending(id, userId)
  await materializeDebtInstallments(userId)
  return (await listDebts(userId)).find((x) => x.id === id)!
}

/** Saldo devedor total (dívidas ativas), para o patrimônio líquido. */
export async function totalDebtBalance(userId: string): Promise<number> {
  return (await listDebts(userId)).filter((d) => !d.archived).reduce((s, d) => s + d.balance, 0)
}

/**
 * Saldo devedor ao fim de cada mês (aproximação pelo calendário de parcelas:
 * considera pagas as parcelas vencidas até o fim do mês).
 */
export async function debtBalanceByMonth(userId: string, months: string[]): Promise<Map<string, number>> {
  const rows = await db.select().from(debts).where(and(eq(debts.userId, userId), eq(debts.archived, false)))
  const out = new Map<string, number>(months.map((m) => [m, 0]))
  for (const d of rows) {
    const schedule = scheduleOf(d)
    for (const m of months) {
      if (dueDateFor(d.firstDueDate, 1).slice(0, 7) > m && d.paidBefore === 0) {
        // antes do 1º vencimento: dívida já existe (se criada antes) — usa o principal
        if (d.createdAt && new Date(d.createdAt).toISOString().slice(0, 7) <= m) out.set(m, out.get(m)! + d.principal)
        continue
      }
      let paid = 0
      for (const r of schedule) if (dueDateFor(d.firstDueDate, r.number).slice(0, 7) <= m) paid = r.number
      paid = Math.max(paid, d.paidBefore)
      const extra = (d.prepayments ?? []).filter((p) => p.afterInstallment === paid && p.date.slice(0, 7) <= m).reduce((acc, p) => acc + p.amount, 0)
      const bal = Math.max((paid === 0 ? d.principal : schedule[paid - 1]?.balance ?? 0) - extra, 0)
      out.set(m, out.get(m)! + bal)
    }
  }
  return out
}
