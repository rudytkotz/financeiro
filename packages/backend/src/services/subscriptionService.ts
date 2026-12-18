/**
 * Detecção de assinaturas e gastos fixos que ainda não viraram recorrentes:
 * mesma descrição (sem números e códigos), valor parecido, em vários meses.
 */
import { and, eq, gte, isNull, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { recurringTransactions, transactions } from '../db/schema.js'
import { normalizeText } from '../lib/text.js'
import { currentMonthISO, shiftMonthISO } from '../lib/dates.js'

export interface SubscriptionSuggestion {
  key: string                // descrição normalizada (identifica a sugestão)
  description: string        // descrição mais recente, como foi lançada
  averageAmount: number      // centavos
  lastAmount: number
  previousAmount: number | null
  priceIncreasePct: number | null // aumento da última cobrança vs a anterior (%)
  dayOfMonth: number
  months: string[]           // meses com cobrança (YYYY-MM), do mais antigo ao mais recente
  categoryId: string | null
  accountId: string | null
  paymentMethod: string
  chargedThisMonth: boolean
}

/** "NETFLIX.COM *123456" e "Netflix.com 98765" → "netflix com". */
export function subscriptionKey(description: string): string {
  return normalizeText(description)
    .replace(/\(\d+\/\d+\)/g, ' ')       // (3/12)
    .replace(/[^a-z\s]/g, ' ')           // números, *, ., -
    .replace(/\b(pg|pag|pagto|br|com|ltda|sa|www)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

interface Charge { description: string; amount: number; date: string; month: string; categoryId: string | null; accountId: string | null; paymentMethod: string }

/** Lógica pura (testável): agrupa as cobranças e decide o que parece assinatura. */
export function detectSubscriptions(charges: Charge[], existingKeys: Set<string>, currentMonth: string, minMonths = 3): SubscriptionSuggestion[] {
  const groups = new Map<string, Charge[]>()
  for (const c of charges) {
    const key = subscriptionKey(c.description)
    if (key.length < 3 || existingKeys.has(key)) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(c)
  }
  const out: SubscriptionSuggestion[] = []
  for (const [key, list] of groups) {
    // Uma cobrança por mês (a maior, se houver mais de uma)
    const byMonth = new Map<string, Charge>()
    for (const c of list) {
      const prev = byMonth.get(c.month)
      if (!prev || c.amount > prev.amount) byMonth.set(c.month, c)
    }
    // Duas cobranças no mesmo mês com frequência = não é mensal
    if (list.length > byMonth.size * 1.5) continue
    const months = [...byMonth.keys()].sort()
    if (months.length < minMonths) continue
    // A última cobrança precisa ser recente (mês atual ou anterior)
    if (months[months.length - 1] < shiftMonthISO(currentMonth, -1)) continue
    const ordered = months.map((m) => byMonth.get(m)!)
    const amounts = ordered.map((c) => c.amount)
    const med = median(amounts)
    if (med <= 0) continue
    // Valores parecidos: todos dentro de ±25% da mediana
    if (amounts.some((a) => Math.abs(a - med) > med * 0.25)) continue
    const last = ordered[ordered.length - 1]
    const prev = ordered.length > 1 ? ordered[ordered.length - 2] : null
    const increase = prev && prev.amount > 0 ? Math.round(((last.amount - prev.amount) / prev.amount) * 1000) / 10 : null
    out.push({
      key,
      description: last.description,
      averageAmount: Math.round(amounts.reduce((s, a) => s + a, 0) / amounts.length),
      lastAmount: last.amount,
      previousAmount: prev?.amount ?? null,
      priceIncreasePct: increase !== null && increase >= 3 ? increase : null,
      dayOfMonth: median(ordered.map((c) => Number(c.date.slice(8, 10)))),
      months,
      categoryId: last.categoryId,
      accountId: last.accountId,
      paymentMethod: last.paymentMethod,
      chargedThisMonth: months.includes(currentMonth),
    })
  }
  return out.sort((a, b) => b.averageAmount - a.averageAmount)
}

export async function findSubscriptions(userId: string): Promise<SubscriptionSuggestion[]> {
  const month = currentMonthISO()
  const since = shiftMonthISO(month, -6)
  const rows = await db
    .select({
      description: transactions.description,
      amount: transactions.amount,
      date: transactions.date,
      month: transactions.referenceMonth,
      categoryId: transactions.categoryId,
      accountId: transactions.accountId,
      paymentMethod: transactions.paymentMethod,
    })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.kind, 'despesa'),
      isNull(transactions.deletedAt),
      isNull(transactions.recurringId),
      isNull(transactions.debtId),
      gte(transactions.referenceMonth, since),
      sql`${transactions.amount} > 0`,
      // compras parceladas não são assinatura
      sql`COALESCE(${transactions.installmentTotal}, 1) <= 1`,
    ))
  const models = await db
    .select({ description: recurringTransactions.description })
    .from(recurringTransactions)
    .where(eq(recurringTransactions.userId, userId))
  const existing = new Set(models.map((m) => subscriptionKey(m.description)))
  return detectSubscriptions(
    rows.map((r) => ({ ...r, month: r.month ?? r.date.slice(0, 7) })),
    existing,
    month,
  )
}
