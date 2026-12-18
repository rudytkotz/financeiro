/**
 * Análises extras do mês: fluxo de entradas e saídas (Sankey), comparativo com
 * o mesmo período do ano anterior, gastos por tag, média por dia da semana e
 * maiores gastos.
 */
import { and, eq, gte, lte, isNull, sql, inArray, desc } from 'drizzle-orm'
import { db } from '../db/index.js'
import { categories, transactions } from '../db/schema.js'
import { shiftMonthISO } from '../lib/dates.js'

export interface InsightsResult {
  month: string
  flow: {
    incomes: { name: string; amount: number }[]
    expenses: { name: string; amount: number }[]
    totalIncome: number
    totalExpenses: number
    saved: number            // receitas − despesas (negativo = faltou)
  }
  yearOverYear: {
    period: string           // ex: "jan a dez"
    currentYear: number
    previousYear: number
    categories: { name: string; current: number; previous: number; changePct: number | null }[]
    totalCurrent: number
    totalPrevious: number
  }
  tags: { tag: string; amount: number; count: number }[]
  weekdays: { weekday: number; label: string; average: number; total: number }[] // média por dia da semana (últimos 3 meses)
  topExpenses: { id: string; date: string; description: string; amount: number; categoryName: string | null }[]
}

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** Agrupa por categoria mãe (subcategorias somam na mãe). */
async function byTopCategory(userId: string, kind: 'despesa' | 'receita', months: string[]) {
  const rows = await db
    .select({
      month: transactions.referenceMonth,
      name: sql<string | null>`COALESCE((SELECT p.name FROM categories p WHERE p.id = ${categories.parentId}), ${categories.name})`,
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.kind, kind),
      isNull(transactions.deletedAt),
      inArray(transactions.referenceMonth, months),
    ))
    .groupBy(transactions.referenceMonth, sql`2`)
  return rows.map((r) => ({ month: r.month ?? '', name: r.name ?? 'Sem categoria', total: Number(r.total) }))
}

function sumByName(rows: { name: string; total: number }[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r.name, (m.get(r.name) ?? 0) + r.total)
  return m
}

/** "mercado, viagem ,  Casa" → ["mercado", "viagem", "casa"] */
export function splitTags(tags: string | null): string[] {
  if (!tags) return []
  return [...new Set(tags.split(/[,;#]/).map((t) => t.trim().toLowerCase()).filter(Boolean))]
}

export async function getInsights(month: string, userId: string): Promise<InsightsResult> {
  // 1. Fluxo do mês
  const inc = sumByName(await byTopCategory(userId, 'receita', [month]))
  const exp = sumByName(await byTopCategory(userId, 'despesa', [month]))
  const toList = (m: Map<string, number>) => [...m.entries()].map(([name, amount]) => ({ name, amount })).filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount)
  let expenses = toList(exp)
  // Muitas categorias poluem o diagrama: as menores viram "Outras"
  if (expenses.length > 8) {
    const rest = expenses.slice(7).reduce((s, x) => s + x.amount, 0)
    expenses = [...expenses.slice(0, 7), { name: 'Outras', amount: rest }]
  }
  const incomes = toList(inc)
  const totalIncome = incomes.reduce((s, x) => s + x.amount, 0)
  const totalExpenses = expenses.reduce((s, x) => s + x.amount, 0)

  // 2. Ano contra ano (janeiro até o mês escolhido)
  const year = Number(month.slice(0, 4))
  const monthNum = Number(month.slice(5, 7))
  const cur: string[] = []
  const prev: string[] = []
  for (let m = 1; m <= monthNum; m++) {
    cur.push(`${year}-${String(m).padStart(2, '0')}`)
    prev.push(`${year - 1}-${String(m).padStart(2, '0')}`)
  }
  const yoyRows = await byTopCategory(userId, 'despesa', [...cur, ...prev])
  const curMap = sumByName(yoyRows.filter((r) => cur.includes(r.month)))
  const prevMap = sumByName(yoyRows.filter((r) => prev.includes(r.month)))
  const names = new Set([...curMap.keys(), ...prevMap.keys()])
  const yoyCats = [...names].map((name) => {
    const c = curMap.get(name) ?? 0
    const p = prevMap.get(name) ?? 0
    return { name, current: c, previous: p, changePct: p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null }
  }).sort((a, b) => b.current - a.current)

  // 3. Tags do mês
  const tagged = await db
    .select({ tags: transactions.tags, amount: transactions.amount })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.kind, 'despesa'),
      isNull(transactions.deletedAt),
      eq(transactions.referenceMonth, month),
      sql`${transactions.tags} IS NOT NULL AND ${transactions.tags} <> ''`,
    ))
  const tagMap = new Map<string, { amount: number; count: number }>()
  for (const t of tagged) {
    for (const tag of splitTags(t.tags)) {
      const e = tagMap.get(tag) ?? { amount: 0, count: 0 }
      e.amount += t.amount
      e.count++
      tagMap.set(tag, e)
    }
  }

  // 4. Dia da semana (últimos 3 meses até o mês escolhido, pela data do gasto)
  const start = `${shiftMonthISO(month, -2)}-01`
  const [ey, em] = month.split('-').map(Number)
  const end = `${month}-${String(new Date(ey, em, 0).getDate()).padStart(2, '0')}`
  const wd = await db
    .select({
      dow: sql<string>`EXTRACT(DOW FROM ${transactions.date})`,
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.kind, 'despesa'),
      isNull(transactions.deletedAt),
      gte(transactions.date, start),
      lte(transactions.date, end),
      // parcelas futuras importadas têm a data da compra original: ficam de fora
      sql`COALESCE(${transactions.installmentCurrent}, 1) <= 1`,
    ))
    .groupBy(sql`1`)
  // Quantas vezes cada dia da semana aparece no período
  const counts = Array(7).fill(0)
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) counts[new Date(t).getUTCDay()]++
  const weekdays = WEEKDAYS.map((label, weekday) => {
    const total = Number(wd.find((r) => Number(r.dow) === weekday)?.total ?? 0)
    return { weekday, label, total, average: counts[weekday] > 0 ? Math.round(total / counts[weekday]) : 0 }
  })

  // 5. Maiores gastos do mês
  const top = await db
    .select({ id: transactions.id, date: transactions.date, description: transactions.description, amount: transactions.amount, categoryName: categories.name })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.kind, 'despesa'),
      isNull(transactions.deletedAt),
      eq(transactions.referenceMonth, month),
    ))
    .orderBy(desc(transactions.amount))
    .limit(10)

  return {
    month,
    flow: { incomes, expenses, totalIncome, totalExpenses, saved: totalIncome - totalExpenses },
    yearOverYear: {
      period: monthNum === 1 ? 'jan' : `jan a ${MONTHS[monthNum - 1]}`,
      currentYear: year,
      previousYear: year - 1,
      categories: yoyCats,
      totalCurrent: yoyCats.reduce((s, c) => s + c.current, 0),
      totalPrevious: yoyCats.reduce((s, c) => s + c.previous, 0),
    },
    tags: [...tagMap.entries()].map(([tag, v]) => ({ tag, ...v })).sort((a, b) => b.amount - a.amount),
    weekdays,
    topExpenses: top,
  }
}
