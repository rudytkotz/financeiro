import { eq, and, isNull, lte, asc } from 'drizzle-orm'
import { db } from '../db/index.js'
import { currentMonthISO, todayISO } from '../lib/dates.js'
import { accounts, transactions } from '../db/schema.js'
import { getBudgets } from './budgetService.js'
import { findSubscriptions } from './subscriptionService.js'
import { listGoals } from './goalService.js'
import { listUnpaidInvoices, openInvoiceMonth, getInvoice } from './invoiceService.js'
import { escapeMarkdown } from '../lib/markdown.js'

export interface Alert {
  kind: 'budget' | 'bill' | 'goal' | 'invoice'
  severity: 'info' | 'warning' | 'danger'
  message: string
}

const currentMonth = currentMonthISO

/** 2026-12-05 → 05/12 */
function formatDay(dateISO: string): string {
  return `${dateISO.slice(8, 10)}/${dateISO.slice(5, 7)}`
}

function formatCurrency(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/**
 * Calcula os alertas relevantes de um usuário no momento:
 *  - Orçamentos estourados ou próximos do limite (>= 90%)
 *  - Contas a pagar vencidas ou a vencer nos próximos 5 dias
 *  - Metas atingidas
 */
export async function getAlerts(userId: string): Promise<Alert[]> {
  const month = currentMonth()
  const alerts: Alert[] = []

  // --- Orçamentos (teto em vigor + sobra acumulada) e teto geral do mês ---
  const budgetSummary = await getBudgets(month, userId)
  for (const b of budgetSummary.rows) {
    if (b.available <= 0) continue
    if (b.spent > b.available) {
      alerts.push({
        kind: 'budget',
        severity: 'danger',
        message: `Orçamento de "${b.categoryName}" estourado: ${formatCurrency(b.spent)} de ${formatCurrency(b.available)}.`,
      })
    } else if (b.percentage >= 90) {
      alerts.push({
        kind: 'budget',
        severity: 'warning',
        message: `Orçamento de "${b.categoryName}" quase no limite: ${b.percentage.toFixed(0)}% usado.`,
      })
    }
  }
  if (budgetSummary.cap) {
    const pct = (budgetSummary.totalSpent / budgetSummary.cap) * 100
    if (pct > 100) {
      alerts.push({ kind: 'budget', severity: 'danger', message: `Teto geral do mês estourado: ${formatCurrency(budgetSummary.totalSpent)} de ${formatCurrency(budgetSummary.cap)}.` })
    } else if (pct >= 90) {
      alerts.push({ kind: 'budget', severity: 'warning', message: `Teto geral do mês quase no limite: ${pct.toFixed(0)}% usado.` })
    }
  }

  // --- Contas a pagar: vencidas e a vencer nos próximos 5 dias ---
  // (as recorrentes viram lançamentos "a pagar" automaticamente)
  const today = todayISO()
  const todayUtc = Date.parse(`${today}T00:00:00Z`)
  const limit = new Date(todayUtc + 5 * 86_400_000).toISOString().slice(0, 10)
  const bills = await db
    .select({ description: transactions.description, amount: transactions.amount, date: transactions.date })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.kind, 'despesa'),
      eq(transactions.paid, false),
      isNull(transactions.deletedAt),
      lte(transactions.date, limit),
    ))
    .orderBy(asc(transactions.date))

  const overdue = bills.filter((b) => b.date < today)
  if (overdue.length > 0) {
    const total = overdue.reduce((s, b) => s + b.amount, 0)
    const names = overdue.slice(0, 3).map((b) => `"${b.description}"`).join(', ')
    const more = overdue.length > 3 ? ` e mais ${overdue.length - 3}` : ''
    alerts.push({
      kind: 'bill',
      severity: 'danger',
      message: overdue.length === 1
        ? `Conta ${names} (${formatCurrency(total)}) está vencida desde ${formatDay(overdue[0].date)}.`
        : `${overdue.length} contas vencidas (${formatCurrency(total)}): ${names}${more}.`,
    })
  }
  for (const b of bills.filter((x) => x.date >= today)) {
    const daysUntil = Math.round((Date.parse(`${b.date}T00:00:00Z`) - todayUtc) / 86_400_000)
    const when = daysUntil === 0 ? 'hoje' : daysUntil === 1 ? 'amanhã' : `em ${daysUntil} dias`
    alerts.push({
      kind: 'bill',
      severity: daysUntil <= 1 ? 'warning' : 'info',
      message: `Conta "${b.description}" (${formatCurrency(b.amount)}) vence ${when} (${formatDay(b.date)}).`,
    })
  }

  // --- Faturas de cartão fechadas e não pagas (vencidas ou a vencer em 5 dias) ---
  for (const inv of await listUnpaidInvoices(userId, limit)) {
    const daysUntil = Math.round((Date.parse(`${inv.dueDate}T00:00:00Z`) - todayUtc) / 86_400_000)
    const when = daysUntil < 0 ? `venceu em ${formatDay(inv.dueDate)}` : daysUntil === 0 ? 'vence hoje' : daysUntil === 1 ? 'vence amanhã' : `vence em ${daysUntil} dias`
    alerts.push({
      kind: 'bill',
      severity: daysUntil < 0 ? 'danger' : daysUntil <= 1 ? 'warning' : 'info',
      message: `Fatura do ${inv.accountName} (${formatCurrency(inv.remaining)}) ${when}.`,
    })
  }

  // --- Fatura do cartão fechando nos próximos 2 dias ---
  const cards = await db
    .select({ id: accounts.id, name: accounts.name, closingDay: accounts.closingDay, dueDay: accounts.dueDay })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.type, 'cartao'), eq(accounts.archived, false)))
  for (const card of cards) {
    if (!card.closingDay || !card.dueDay) continue
    const inv = await getInvoice(card.id, openInvoiceMonth(card.closingDay, card.dueDay, today), userId)
    if (inv.total <= 0) continue
    const daysUntil = Math.round((Date.parse(`${inv.closingDate}T00:00:00Z`) - todayUtc) / 86_400_000)
    if (daysUntil < 0 || daysUntil > 2) continue
    const when = daysUntil === 0 ? 'fecha hoje' : daysUntil === 1 ? 'fecha amanhã' : `fecha em ${daysUntil} dias`
    alerts.push({
      kind: 'invoice',
      severity: 'info',
      message: `Fatura do ${card.name} ${when} com ${formatCurrency(inv.total)} (vence ${formatDay(inv.dueDate)}).`,
    })
  }

  // --- Assinaturas que subiram de preço (cobrança deste mês) ---
  for (const sub of await findSubscriptions(userId)) {
    if (!sub.chargedThisMonth || !sub.priceIncreasePct || sub.previousAmount == null) continue
    alerts.push({
      kind: 'bill',
      severity: 'info',
      message: `"${sub.description}" subiu ${sub.priceIncreasePct.toLocaleString('pt-BR')}%: de ${formatCurrency(sub.previousAmount)} para ${formatCurrency(sub.lastAmount)}.`,
    })
  }

  // --- Metas atingidas (inclusive as ligadas ao saldo de uma conta) ---
  const goalRows = await listGoals(userId)
  for (const g of goalRows) {
    if (g.archived) continue
    if (g.pace === 'atrasada' && g.monthlyNeeded && g.targetDate) {
      alerts.push({
        kind: 'goal',
        severity: 'warning',
        message: `Meta "${g.name}" está atrasada: guarde ${formatCurrency(g.monthlyNeeded)} por mês para chegar até ${formatDay(g.targetDate)}/${g.targetDate.slice(0, 4)}.`,
      })
    }
    if (g.targetAmount > 0 && g.currentAmount >= g.targetAmount) {
      alerts.push({
        kind: 'goal',
        severity: 'info',
        message: `🎉 Meta "${g.name}" atingida! Você juntou ${formatCurrency(g.currentAmount)}.`,
      })
    }
  }

  return alerts
}

/** Formata os alertas numa mensagem de texto para o Telegram. */
export function formatAlertsMessage(alerts: Alert[]): string {
  if (alerts.length === 0) return '✅ Tudo em dia! Nenhum alerta no momento.'

  const icon = (s: Alert['severity']) => (s === 'danger' ? '🔴' : s === 'warning' ? '🟡' : 'ℹ️')
  const lines = alerts.map((a) => `${icon(a.severity)} ${escapeMarkdown(a.message)}`)
  return `🔔 *Seus alertas:*\n\n${lines.join('\n')}`
}
