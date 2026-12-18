import { eq, and, gt, lte, lt, ne, or, isNull, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { accounts, transactions } from '../db/schema.js'
import type { Transaction } from '../db/schema.js'
import { makeError, type ServiceError } from '../lib/errors.js'
import { signedOutflowSql } from '../lib/money.js'
import { todayISO } from '../lib/dates.js'
import { createTransfer } from './transactionService.js'

export type { ServiceError }

export interface InvoiceSummary {
  accountId: string
  accountName: string
  referenceMonth: string        // YYYY-MM do vencimento
  closingDate: string           // YYYY-MM-DD (fechamento desta fatura)
  dueDate: string               // YYYY-MM-DD (vencimento desta fatura)
  previousClosingDate: string   // YYYY-MM-DD (fechamento da fatura anterior)
  total: number                 // centavos (soma das despesas do ciclo)
  creditLimit: number | null
  limitUsagePct: number | null  // total do ciclo / limite
  paidAmount: number            // centavos já pagos desta fatura
  remaining: number             // centavos que faltam pagar (nunca negativo)
  status: InvoiceStatus
  transactions: Transaction[]
}

/**
 * aberta: ainda recebendo compras · fechada: fechou e aguarda pagamento ·
 * parcial: pagou uma parte · paga: quitada · vencida: passou do vencimento
 * sem quitar · vazia: sem gastos no ciclo
 */
export type InvoiceStatus = 'aberta' | 'fechada' | 'parcial' | 'paga' | 'vencida' | 'vazia'

export function invoiceStatus(params: { total: number; paid: number; today: string; closingDate: string; dueDate: string }): InvoiceStatus {
  const { total, paid, today, closingDate, dueDate } = params
  if (total <= 0) return 'vazia'
  if (paid >= total) return 'paga'
  if (today <= closingDate) return 'aberta'
  if (today > dueDate) return 'vencida'
  return paid > 0 ? 'parcial' : 'fechada'
}

function clampDay(year: number, month1to12: number, day: number): string {
  const lastDay = new Date(year, month1to12, 0).getDate()
  const d = Math.min(day, lastDay)
  return `${year}-${String(month1to12).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function addMonths(year: number, month1to12: number, delta: number): { year: number; month: number } {
  const zero = month1to12 - 1 + delta
  const y = year + Math.floor(zero / 12)
  const m = ((zero % 12) + 12) % 12
  return { year: y, month: m + 1 }
}

/**
 * Calcula a fatura de um cartão para o mês de vencimento informado.
 *
 * Ciclo: a fatura que vence em `month` fecha no `closingDay` do mês do
 * vencimento quando o fechamento vem antes do vencimento (ex: fecha dia 3,
 * vence dia 10); se o dia de fechamento for maior ou igual ao de vencimento
 * (ex: fecha dia 27, vence dia 5), o fechamento é no mês anterior.
 *
 * Composição:
 *  - Lançamentos importados de fatura (source 'csv', inclusive as parcelas
 *    futuras geradas na importação) entram pelo mês de referência, que já é o
 *    mês da fatura — a data deles é a da compra original, não a do ciclo.
 *  - Lançamentos manuais entram pela data, dentro do ciclo
 *    (fechamento anterior, fechamento atual].
 *  - Itens na lixeira não entram.
 */
export async function getInvoice(accountId: string, month: string, userId: string): Promise<InvoiceSummary> {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw makeError(422, 'VALIDATION_ERROR', 'Mês inválido. Formato esperado: YYYY-MM.')
  }

  const [account] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .limit(1)
  if (!account) throw makeError(404, 'NOT_FOUND', 'Conta não encontrada.')
  if (account.type !== 'cartao') throw makeError(422, 'NOT_A_CARD', 'A conta informada não é um cartão de crédito.')

  const closingDay = account.closingDay ?? 1
  const dueDay = account.dueDay ?? 10

  const [year, mon] = month.split('-').map(Number)

  // Fechamento desta fatura e da anterior
  const closingRef = closingDay < dueDay ? { year, month: mon } : addMonths(year, mon, -1)
  const closingDate = clampDay(closingRef.year, closingRef.month, closingDay)
  const prev = addMonths(closingRef.year, closingRef.month, -1)
  const previousClosingDate = clampDay(prev.year, prev.month, closingDay)
  const dueDate = clampDay(year, mon, dueDay)

  const cycleTxs = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.userId, userId),
        eq(transactions.kind, 'despesa'),
        isNull(transactions.deletedAt),
        or(
          // Importados: pelo mês da fatura
          and(eq(transactions.source, 'csv'), eq(transactions.referenceMonth, month)),
          // Manuais: pela data, no intervalo (previousClosing, closing]
          and(
            ne(transactions.source, 'csv'),
            gt(transactions.date, previousClosingDate),
            lte(transactions.date, closingDate),
          ),
        ),
      ),
    )
    .orderBy(transactions.date)

  const total = cycleTxs.reduce((sum, t) => sum + t.amount, 0)

  // Pagamentos: transferências para o cartão marcadas com o mês desta fatura,
  // mais as antigas sem marcação feitas depois do fechamento e até o
  // fechamento seguinte (o período em que esta fatura é paga).
  const nextRef = addMonths(closingRef.year, closingRef.month, 1)
  const nextClosingDate = clampDay(nextRef.year, nextRef.month, closingDay)
  const [paidRow] = await db
    .select({ total: sql<string>`COALESCE(SUM(-${transactions.amount}), 0)` })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.userId, userId),
        eq(transactions.kind, 'transfer'),
        lt(transactions.amount, 0),
        isNull(transactions.deletedAt),
        or(
          eq(transactions.invoiceMonth, month),
          and(
            isNull(transactions.invoiceMonth),
            gt(transactions.date, closingDate),
            lte(transactions.date, nextClosingDate),
          ),
        ),
      ),
    )
  const paidAmount = Math.max(0, Number(paidRow?.total ?? 0))
  const creditLimit = account.creditLimit ?? null
  const limitUsagePct = creditLimit && creditLimit > 0
    ? Math.round((total / creditLimit) * 10000) / 100
    : null

  return {
    accountId: account.id,
    accountName: account.name,
    referenceMonth: month,
    closingDate,
    dueDate,
    previousClosingDate,
    total,
    creditLimit,
    limitUsagePct,
    paidAmount,
    remaining: Math.max(0, total - paidAmount),
    status: invoiceStatus({ total, paid: paidAmount, today: todayISO(), closingDate, dueDate }),
    transactions: cycleTxs,
  }
}

/**
 * Uso atual do limite de um cartão: compras menos pagamentos (transferências
 * para o cartão), estornos e reembolsos. Ignora itens na lixeira; nunca
 * negativo.
 */
export async function getCardUsage(accountId: string, userId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`COALESCE(SUM(${signedOutflowSql}), 0)` })
    .from(transactions)
    .where(and(eq(transactions.accountId, accountId), eq(transactions.userId, userId), isNull(transactions.deletedAt)))
  return Math.max(0, Number(row.total))
}

/**
 * Mês (de vencimento) da fatura que está recebendo compras hoje.
 * Ex: fecha dia 3 e vence dia 10 → em 02/12 é a de dezembro; em 05/12, a de
 * janeiro. Fecha dia 27 e vence dia 5 → em 20/12 é a de janeiro.
 */
export function openInvoiceMonth(closingDay: number, dueDay: number, today: string = todayISO()): string {
  const [y, m] = today.split('-').map(Number)
  // Fatura cujo fechamento cai no mês de hoje
  const closesThisMonth = closingDay < dueDay ? { year: y, month: m } : addMonths(y, m, 1)
  const closingThisMonth = clampDay(y, m, closingDay)
  const target = today <= closingThisMonth ? closesThisMonth : addMonths(closesThisMonth.year, closesThisMonth.month, 1)
  return `${target.year}-${String(target.month).padStart(2, '0')}`
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const r = addMonths(y, m, delta)
  return `${r.year}-${String(r.month).padStart(2, '0')}`
}

export interface InvoiceListItem extends Omit<InvoiceSummary, 'transactions'> {
  transactionCount: number
}

export interface InvoicesOverview {
  accountId: string
  openMonth: string            // fatura que está recebendo compras hoje
  creditLimit: number | null
  usage: number                // limite usado (inclui parcelas futuras)
  available: number | null     // limite disponível
  invoices: InvoiceListItem[]  // fatura anterior, a aberta e as próximas
}

/**
 * Linha do tempo das faturas de um cartão: a anterior (para pagar), a aberta e
 * as próximas `months - 1` (com o peso das parcelas futuras).
 */
export async function listInvoices(accountId: string, userId: string, months = 6): Promise<InvoicesOverview> {
  const [account] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .limit(1)
  if (!account) throw makeError(404, 'NOT_FOUND', 'Conta não encontrada.')
  if (account.type !== 'cartao') throw makeError(422, 'NOT_A_CARD', 'A conta informada não é um cartão de crédito.')

  const openMonth = openInvoiceMonth(account.closingDay ?? 1, account.dueDay ?? 10)
  const list: InvoiceListItem[] = []
  for (let i = -1; i < months; i++) {
    const { transactions: txs, ...rest } = await getInvoice(accountId, shiftMonth(openMonth, i), userId)
    list.push({ ...rest, transactionCount: txs.length })
  }

  const usage = await getCardUsage(accountId, userId)
  const creditLimit = account.creditLimit ?? null
  return {
    accountId,
    openMonth,
    creditLimit,
    usage,
    available: creditLimit != null ? creditLimit - usage : null,
    invoices: list,
  }
}

export interface PayInvoiceData {
  month: string          // YYYY-MM da fatura
  fromAccountId: string  // conta de onde sai o pagamento
  amount?: number        // centavos (padrão: o que falta pagar)
  date?: string          // padrão: hoje
}

/** Paga (total ou parcialmente) uma fatura: transferência da conta para o cartão. */
export async function payInvoice(accountId: string, data: PayInvoiceData, userId: string): Promise<InvoiceSummary> {
  const invoice = await getInvoice(accountId, data.month, userId)
  const amount = data.amount ?? invoice.remaining
  if (!amount || amount <= 0) {
    throw makeError(422, 'NOTHING_TO_PAY', 'Esta fatura não tem valor a pagar.')
  }
  const [mm, yyyy] = [data.month.slice(5, 7), data.month.slice(0, 4)]
  const result = await createTransfer(
    {
      fromAccountId: data.fromAccountId,
      toAccountId: accountId,
      amount,
      date: data.date ?? todayISO(),
      description: `Pagamento fatura ${mm}/${yyyy}`,
    },
    userId,
  )
  await db
    .update(transactions)
    .set({ invoiceMonth: data.month })
    .where(and(eq(transactions.transferId, result.transferId), eq(transactions.userId, userId)))
  return getInvoice(accountId, data.month, userId)
}

export interface InvoiceDue {
  accountId: string
  accountName: string
  referenceMonth: string
  dueDate: string
  remaining: number
  status: InvoiceStatus
}

/**
 * Faturas fechadas e não quitadas de todos os cartões do usuário (inclui as
 * vencidas), com vencimento até `untilISO`. Usado em contas a pagar e alertas.
 */
export async function listUnpaidInvoices(userId: string, untilISO: string): Promise<InvoiceDue[]> {
  const cards = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.type, 'cartao'), eq(accounts.archived, false)))
  const out: InvoiceDue[] = []
  for (const card of cards) {
    const open = openInvoiceMonth(card.closingDay ?? 1, card.dueDay ?? 10)
    // A fatura anterior à aberta (fechada) e a de antes (pode estar vencida)
    for (const ym of [shiftMonth(open, -2), shiftMonth(open, -1)]) {
      const inv = await getInvoice(card.id, ym, userId)
      if (!['fechada', 'parcial', 'vencida'].includes(inv.status)) continue
      if (inv.dueDate > untilISO) continue
      out.push({
        accountId: card.id,
        accountName: card.name,
        referenceMonth: ym,
        dueDate: inv.dueDate,
        remaining: inv.remaining,
        status: inv.status,
      })
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
}
