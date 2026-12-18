import { eq, and, sql, lte, desc } from 'drizzle-orm'
import { db } from '../db/index.js'
import { budgets, budgetCaps, categories, transactions } from '../db/schema.js'
import { makeError, type ServiceError } from '../lib/errors.js'
import { shiftMonthISO } from '../lib/dates.js'

export type { ServiceError }

export interface BudgetRow {
  id: string | null          // linha gravada no próprio mês (null se herdada ou inexistente)
  categoryId: string
  categoryName: string
  categoryColor: string | null
  amount: number             // teto planejado do mês (centavos); 0 se não definido
  rollover: boolean          // sobra passa para o mês seguinte
  carryOver: number          // sobra acumulada dos meses anteriores (centavos)
  available: number          // amount + carryOver
  inheritedFrom: string | null // YYYY-MM de onde o teto foi herdado (null se definido neste mês)
  suggested: number          // média de gasto dos 3 meses anteriores (centavos, arredondada)
  spent: number              // gasto realizado no mês (centavos, apenas despesas)
  remaining: number          // available - spent
  percentage: number         // spent / available * 100 (0 se available = 0)
}

export interface BudgetSummary {
  month: string
  totalBudget: number        // soma do disponível de todas as categorias
  totalSpent: number         // gasto total do mês (todas as categorias)
  cap: number | null         // teto geral do mês (centavos)
  capInheritedFrom: string | null
  rows: BudgetRow[]
}

const LOOKBACK = 12

function assertMonth(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw makeError(422, 'VALIDATION_ERROR', 'Mês inválido. Formato esperado: YYYY-MM.')
  }
}

interface StoredBudget { id: string; categoryId: string; month: string; amount: number; rollover: boolean }

/** Teto em vigor no mês: a última definição feita naquele mês ou antes. */
export function effectiveBudget(rows: StoredBudget[], month: string): StoredBudget | null {
  let best: StoredBudget | null = null
  for (const r of rows) if (r.month <= month && (!best || r.month > best.month)) best = r
  return best
}

/**
 * Sobra acumulada que chega em `month`: percorre os meses anteriores
 * (até 12) somando teto − gasto enquanto o acúmulo estiver ligado. Um mês
 * estourado zera a sobra (não gera dívida para o mês seguinte).
 */
export function computeCarryOver(rows: StoredBudget[], spentByMonth: Map<string, number>, month: string): number {
  let carry = 0
  for (let i = LOOKBACK; i >= 1; i--) {
    const m = shiftMonthISO(month, -i)
    const eff = effectiveBudget(rows, m)
    if (!eff || !eff.rollover || eff.amount <= 0) {
      carry = 0
      continue
    }
    carry = Math.max(0, eff.amount + carry - (spentByMonth.get(m) ?? 0))
  }
  return carry
}

/** Arredonda para cima em múltiplos de R$ 10. */
function roundSuggestion(cents: number): number {
  return cents <= 0 ? 0 : Math.ceil(cents / 1000) * 1000
}

/**
 * Orçamento do mês: para cada categoria de despesa, o teto em vigor (que
 * vale até ser alterado), a sobra acumulada, a sugestão pela média e o gasto.
 */
export async function getBudgets(month: string, userId: string): Promise<BudgetSummary> {
  assertMonth(month)

  const cats = await db
    .select({ id: categories.id, name: categories.name, color: categories.color, kind: categories.kind })
    .from(categories)
    .where(eq(categories.userId, userId))
    .orderBy(categories.name)

  const stored: StoredBudget[] = await db
    .select({ id: budgets.id, categoryId: budgets.categoryId, month: budgets.month, amount: budgets.amount, rollover: budgets.rollover })
    .from(budgets)
    .where(and(eq(budgets.userId, userId), lte(budgets.month, month)))

  const firstMonth = shiftMonthISO(month, -LOOKBACK)
  const spentRows = await db
    .select({
      month: transactions.referenceMonth,
      categoryId: transactions.categoryId,
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(sql`${transactions.referenceMonth} BETWEEN ${firstMonth} AND ${month}
      AND ${transactions.userId} = ${userId}
      AND ${transactions.kind} = 'despesa'
      AND ${transactions.deletedAt} IS NULL`)
    .groupBy(transactions.referenceMonth, transactions.categoryId)

  const spentByCat = new Map<string, Map<string, number>>()
  let totalSpent = 0
  for (const r of spentRows) {
    const key = r.categoryId ?? '__none__'
    if (!spentByCat.has(key)) spentByCat.set(key, new Map())
    spentByCat.get(key)!.set(r.month ?? '', Number(r.total))
    if (r.month === month) totalSpent += Number(r.total)
  }

  const byCat = new Map<string, StoredBudget[]>()
  for (const b of stored) {
    if (!byCat.has(b.categoryId)) byCat.set(b.categoryId, [])
    byCat.get(b.categoryId)!.push(b)
  }

  const rows: BudgetRow[] = cats
    .filter((c) => c.kind !== 'receita')
    .map((cat) => {
      const list = byCat.get(cat.id) ?? []
      const eff = effectiveBudget(list, month)
      const spentMap = spentByCat.get(cat.id) ?? new Map<string, number>()
      const amount = eff?.amount ?? 0
      const rollover = eff?.rollover ?? false
      const carryOver = rollover && amount > 0 ? computeCarryOver(list, spentMap, month) : 0
      const available = amount + carryOver
      const spent = spentMap.get(month) ?? 0
      const last3 = [1, 2, 3].map((i) => spentMap.get(shiftMonthISO(month, -i)) ?? 0)
      const suggested = roundSuggestion(last3.reduce((s, v) => s + v, 0) / 3)
      return {
        id: eff && eff.month === month ? eff.id : null,
        categoryId: cat.id,
        categoryName: cat.name,
        categoryColor: cat.color,
        amount,
        rollover,
        carryOver,
        available,
        inheritedFrom: eff && eff.month !== month ? eff.month : null,
        suggested,
        spent,
        remaining: available - spent,
        percentage: available > 0 ? Math.round((spent / available) * 10000) / 100 : 0,
      }
    })

  const [capRow] = await db
    .select({ month: budgetCaps.month, amount: budgetCaps.amount })
    .from(budgetCaps)
    .where(and(eq(budgetCaps.userId, userId), lte(budgetCaps.month, month)))
    .orderBy(desc(budgetCaps.month))
    .limit(1)

  const totalBudget = rows.reduce((s, r) => s + r.available, 0)
  return {
    month,
    totalBudget,
    totalSpent,
    cap: capRow && capRow.amount > 0 ? capRow.amount : null,
    capInheritedFrom: capRow && capRow.amount > 0 && capRow.month !== month ? capRow.month : null,
    rows,
  }
}

/**
 * Define o teto de uma categoria a partir de `month` (vale para os meses
 * seguintes até ser alterado). amount = 0 encerra o orçamento a partir daí.
 */
export async function setBudget(
  categoryId: string,
  month: string,
  amount: number,
  userId: string,
  rollover?: boolean,
): Promise<void> {
  assertMonth(month)
  if (!Number.isInteger(amount) || amount < 0) {
    throw makeError(422, 'VALIDATION_ERROR', 'O valor do orçamento deve ser zero ou positivo.')
  }

  const [cat] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
    .limit(1)
  if (!cat) throw makeError(404, 'NOT_FOUND', 'Categoria não encontrada.')

  const list: StoredBudget[] = await db
    .select({ id: budgets.id, categoryId: budgets.categoryId, month: budgets.month, amount: budgets.amount, rollover: budgets.rollover })
    .from(budgets)
    .where(and(eq(budgets.categoryId, categoryId), eq(budgets.userId, userId)))

  const existing = list.find((b) => b.month === month)
  const previous = effectiveBudget(list.filter((b) => b.month < month), shiftMonthISO(month, -1))
  const nextRollover = rollover ?? existing?.rollover ?? previous?.rollover ?? false

  // Igual ao que já vinha do mês anterior: não precisa de linha própria
  if (previous && previous.amount === amount && previous.rollover === nextRollover) {
    if (existing) await db.delete(budgets).where(eq(budgets.id, existing.id))
    return
  }
  // Sem orçamento antes e zerando agora: nada a guardar
  if (!previous && amount === 0) {
    if (existing) await db.delete(budgets).where(eq(budgets.id, existing.id))
    return
  }

  if (existing) {
    await db.update(budgets).set({ amount, rollover: nextRollover }).where(eq(budgets.id, existing.id))
  } else {
    await db.insert(budgets).values({ categoryId, month, amount, rollover: nextRollover, userId })
  }
}

/** Teto geral do mês (vale até ser alterado; 0 remove a partir deste mês). */
export async function setBudgetCap(month: string, amount: number, userId: string): Promise<void> {
  assertMonth(month)
  if (!Number.isInteger(amount) || amount < 0) {
    throw makeError(422, 'VALIDATION_ERROR', 'O teto deve ser zero ou positivo.')
  }
  await db
    .insert(budgetCaps)
    .values({ month, amount, userId })
    .onConflictDoUpdate({ target: [budgetCaps.userId, budgetCaps.month], set: { amount } })
}

/** Preenche com a média dos 3 meses anteriores as categorias ainda sem teto. */
export async function applyBudgetSuggestions(month: string, userId: string): Promise<number> {
  const summary = await getBudgets(month, userId)
  let applied = 0
  for (const r of summary.rows) {
    if (r.amount > 0 || r.suggested <= 0) continue
    await setBudget(r.categoryId, month, r.suggested, userId)
    applied++
  }
  return applied
}
