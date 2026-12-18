/**
 * Mensagens proativas do Telegram montadas pelo agendador interno:
 *  - alertas diários (contas a vencer, orçamento no limite, fatura fechando)
 *  - resumo semanal (domingo)
 *  - fechamento mensal (dia 1, sobre o mês anterior)
 */
import { and, eq, isNull, sql, inArray, type SQL } from 'drizzle-orm'
import { db } from '../db/index.js'
import { categories, transactions } from '../db/schema.js'
import { addDaysISO, shiftMonthISO } from '../lib/dates.js'
import { escapeMarkdown } from '../lib/markdown.js'
import { getAlerts, formatAlertsMessage } from './alertService.js'
import { listBills } from './transactionService.js'

function brl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function ddmm(dateISO: string): string {
  return `${dateISO.slice(8, 10)}/${dateISO.slice(5, 7)}`
}

function pctChange(now: number, before: number): string {
  if (before <= 0) return ''
  const pct = Math.round(((now - before) / before) * 100)
  if (pct === 0) return ' (igual ao período anterior)'
  return pct > 0 ? ` (▲ ${pct}% vs anterior)` : ` (▼ ${Math.abs(pct)}% vs anterior)`
}

/** Alertas do dia. Só retorna mensagem se houver algo que pede atenção. */
export async function buildDailyDigest(userId: string): Promise<string | null> {
  const alerts = (await getAlerts(userId)).filter((a) => a.kind !== 'goal')
  if (alerts.length === 0) return null
  return formatAlertsMessage(alerts).replace('🔔 *Seus alertas:*', '☀️ *Bom dia! Alertas de hoje:*')
}

interface CategoryTotal {
  name: string
  total: number
}

async function expensesByCategory(userId: string, where: SQL): Promise<CategoryTotal[]> {
  const rows = await db
    .select({
      name: categories.name,
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.kind, 'despesa'),
      isNull(transactions.deletedAt),
      where,
    ))
    .groupBy(categories.name)
  return rows
    .map((r) => ({ name: r.name ?? 'Sem categoria', total: Number(r.total) }))
    .filter((r) => r.total !== 0)
    .sort((a, b) => b.total - a.total)
}

/**
 * Resumo da semana que termina em `today` (inclusive): quanto saiu nos últimos
 * 7 dias, comparação com os 7 anteriores, maiores categorias e o que vence na
 * próxima semana. Retorna null se não houve movimento nem contas a vencer.
 */
export async function buildWeeklySummary(userId: string, today: string): Promise<string | null> {
  const start = addDaysISO(today, -6)
  const prevStart = addDaysISO(today, -13)
  const prevEnd = addDaysISO(today, -7)

  const week = await expensesByCategory(userId, sql`${transactions.date} BETWEEN ${start} AND ${today}`)
  const prev = await expensesByCategory(userId, sql`${transactions.date} BETWEEN ${prevStart} AND ${prevEnd}`)
  const total = week.reduce((s, c) => s + c.total, 0)
  const prevTotal = prev.reduce((s, c) => s + c.total, 0)

  const bills = await listBills(userId, 7)
  const upcoming = bills.upcoming.filter((t) => t.kind === 'despesa')
  const dueTotal = upcoming.reduce((s, t) => s + t.amount, 0) + bills.invoices.filter((i) => i.dueDate >= today).reduce((s, i) => s + i.remaining, 0)

  if (total === 0 && upcoming.length === 0 && bills.invoices.length === 0 && bills.overdue.length === 0) return null

  const lines = [`🗓️ *Resumo da semana (${ddmm(start)} a ${ddmm(today)})*`, `Gastos: ${brl(total)}${pctChange(total, prevTotal)}`]
  if (week.length > 0) {
    lines.push('', '*Onde mais gastou*')
    for (const c of week.slice(0, 3)) lines.push(`• ${escapeMarkdown(c.name)}: ${brl(c.total)}`)
  }
  if (dueTotal > 0) lines.push('', `🧾 Vence nos próximos 7 dias: ${brl(dueTotal)}`)
  const overdue = bills.overdue.filter((t) => t.kind === 'despesa')
  if (overdue.length > 0) {
    lines.push(`⚠️ ${overdue.length} conta(s) vencida(s): ${brl(overdue.reduce((s, t) => s + t.amount, 0))}`)
  }
  lines.push('', 'Detalhes: /contas · /mes')
  return lines.join('\n')
}

/**
 * Fechamento do mês `month` (YYYY-MM): receitas, despesas, quanto sobrou,
 * comparação com o mês anterior e as categorias que mais mudaram.
 */
export async function buildMonthlyClose(userId: string, month: string): Promise<string | null> {
  const previous = shiftMonthISO(month, -1)
  const rows = await db
    .select({
      month: transactions.referenceMonth,
      kind: transactions.kind,
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      isNull(transactions.deletedAt),
      inArray(transactions.referenceMonth, [month, previous]),
      inArray(transactions.kind, ['despesa', 'receita']),
    ))
    .groupBy(transactions.referenceMonth, transactions.kind)
  const get = (m: string, k: string) => Number(rows.find((r) => r.month === m && r.kind === k)?.total ?? 0)
  const gasto = get(month, 'despesa')
  const recebido = get(month, 'receita')
  const gastoAnterior = get(previous, 'despesa')
  if (gasto === 0 && recebido === 0) return null

  const cats = await expensesByCategory(userId, sql`${transactions.referenceMonth} = ${month}`)
  const prevCats = await expensesByCategory(userId, sql`${transactions.referenceMonth} = ${previous}`)
  const prevMap = new Map(prevCats.map((c) => [c.name, c.total]))

  const label = `${month.slice(5)}/${month.slice(0, 4)}`
  const sobra = recebido - gasto
  const lines = [
    `📅 *Fechamento de ${label}*`,
    `Receitas: ${brl(recebido)}`,
    `Despesas: ${brl(gasto)}${pctChange(gasto, gastoAnterior)}`,
    sobra >= 0 ? `✅ Sobrou: ${brl(sobra)}` : `🔴 Faltou: ${brl(-sobra)}`,
  ]
  if (recebido > 0 && sobra > 0) lines.push(`Você guardou ${Math.round((sobra / recebido) * 100)}% do que recebeu.`)
  if (cats.length > 0) {
    lines.push('', '*Maiores categorias*')
    for (const c of cats.slice(0, 5)) {
      const before = prevMap.get(c.name) ?? 0
      const diff = before > 0 ? ` (${c.total >= before ? '+' : '−'}${brl(Math.abs(c.total - before))})` : ''
      lines.push(`• ${escapeMarkdown(c.name)}: ${brl(c.total)}${diff}`)
    }
  }
  return lines.join('\n')
}

export const _internals = { pctChange }
