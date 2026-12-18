import { eq, and, or, isNull, inArray, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { transactions, categories, dependents } from '../db/schema.js'
import { getIncome } from './incomeService.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ExpenseByCategory {
  categoryId: string | null
  categoryName: string
  amount: number
  percentage: number
  // Subcategorias (quando houver), somadas no total da categoria mãe
  children?: Array<{ categoryId: string; categoryName: string; amount: number }>
}

export interface ExpenseByDependent {
  dependentId: string
  dependentName: string
  amount: number
}

export interface ExpenseByPaymentMethod {
  paymentMethod: string
  amount: number
  count: number
}

export interface DashboardSummary {
  month: string
  totalExpenses: number
  totalUserExpenses: number
  incomeAmount: number | null       // renda principal (recorrente) em vigor no mês
  transactionIncome: number         // receitas lançadas como transações no mês
  totalIncome: number               // receitas lançadas no mês (inclui a renda principal)
  balance: number | null
  expensesByCategory: ExpenseByCategory[]
  expensesByDependent: ExpenseByDependent[]
  expensesByPaymentMethod: ExpenseByPaymentMethod[]
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getMonthRange(month: string): { firstDay: string; lastDay: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month)
  if (!match) return null

  const year = parseInt(match[1], 10)
  const m = parseInt(match[2], 10)
  if (m < 1 || m > 12) return null

  const firstDay = `${month}-01`
  const lastDate = new Date(year, m, 0)
  const lastDay = `${year}-${String(m).padStart(2, '0')}-${String(lastDate.getDate()).padStart(2, '0')}`
  return { firstDay, lastDay }
}

/**
 * Condição SQL para transações do mês: usar referenceMonth diretamente
 */
function monthCondition(month: string) {
  return sql`${transactions.referenceMonth} = ${month}`
}

// ---------------------------------------------------------------------------
// DashboardService
// ---------------------------------------------------------------------------

export interface DashboardFilters {
  /** Dependentes a incluir; null na lista = sem dependente (pessoal). undefined/vazio = todos. */
  dependentIds?: (string | null)[]
  paymentMethod?: string        // filtra por forma de pagamento
}

export async function getDashboard(month: string, userId?: string, filters: DashboardFilters = {}): Promise<DashboardSummary> {
  const range = getMonthRange(month)

  if (!range) {
    return {
      month,
      totalExpenses: 0,
      totalUserExpenses: 0,
      incomeAmount: null,
      transactionIncome: 0,
      totalIncome: 0,
      balance: null,
      expensesByCategory: [],
      expensesByDependent: [],
      expensesByPaymentMethod: [],
    }
  }

  const monthCond = monthCondition(month)
  const userCond = userId ? sql`${transactions.userId} = ${userId}` : sql`1=1`
  const notDeleted = sql`${transactions.deletedAt} IS NULL`
  // Condição base para DESPESAS (exclui receitas e itens na lixeira)
  const fullCond = sql`${monthCond} AND ${userCond} AND ${notDeleted} AND ${transactions.kind} = 'despesa'`

  // 1. Total geral de gastos (apenas despesas do mês)
  const [totalResult] = await db
    .select({
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(fullCond)

  const totalExpenses = Number(totalResult.total)

  // 2. Total de gastos do usuário (sem dependente)
  const [userExpensesResult] = await db
    .select({
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(sql`${fullCond} AND ${transactions.dependentId} IS NULL`)

  const totalUserExpenses = Number(userExpensesResult.total)

  // 2b. Receitas lançadas como transação no mês
  const [incomeTxResult] = await db
    .select({
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(sql`${monthCond} AND ${userCond} AND ${notDeleted} AND ${transactions.kind} = 'receita'`)

  const transactionIncome = Number(incomeTxResult.total)

  // 3. Renda principal (recorrente de receita) — só informativa: ela já
  //    vira lançamento de receita todo mês e entra em transactionIncome.
  const mainIncome = userId ? await getIncome(month, userId) : null
  const incomeAmount = mainIncome?.amount ?? 0
  const totalIncome = transactionIncome
  const balance = totalIncome - totalExpenses

  // 4. Gastos por categoria (com filtros opcionais de dependente e forma de pagamento)
  // Monta condições extras de forma segura usando Drizzle ORM
  const catExtraConds: ReturnType<typeof eq>[] = []
  if (filters.dependentIds && filters.dependentIds.length > 0) {
    const ids = filters.dependentIds.filter((d): d is string => d !== null)
    const includePersonal = filters.dependentIds.includes(null)
    const parts = [
      ...(ids.length > 0 ? [inArray(transactions.dependentId, ids)] : []),
      ...(includePersonal ? [isNull(transactions.dependentId)] : []),
    ]
    catExtraConds.push((parts.length === 1 ? parts[0] : or(...parts)) as any)
  }
  if (filters.paymentMethod) {
    catExtraConds.push(eq(transactions.paymentMethod, filters.paymentMethod) as any)
  }

  const catCond = catExtraConds.length > 0
    ? and(fullCond, ...catExtraConds)!
    : fullCond

  const categoryExpenses = await db
    .select({
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      parentId: categories.parentId,
      parentName: sql<string | null>`(SELECT p.name FROM categories p WHERE p.id = ${categories.parentId})`,
      amount: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(catCond)
    .groupBy(transactions.categoryId, categories.name, categories.parentId)

  // Agrupa pela categoria mãe; as subcategorias viram `children`
  const grouped = new Map<string, ExpenseByCategory>()
  for (const row of categoryExpenses) {
    const amount = Number(row.amount)
    const topId = row.parentId ?? row.categoryId!
    const topName = row.parentId ? (row.parentName ?? row.categoryName) : row.categoryName
    const entry = grouped.get(topId) ?? { categoryId: topId, categoryName: topName, amount: 0, percentage: 0 }
    entry.amount += amount
    if (row.parentId) {
      entry.children = [...(entry.children ?? []), { categoryId: row.categoryId!, categoryName: row.categoryName, amount }]
    }
    grouped.set(topId, entry)
  }
  const expensesByCategory: ExpenseByCategory[] = [...grouped.values()].map((e) => ({
    ...e,
    children: e.children?.sort((a, b) => b.amount - a.amount),
    percentage: totalExpenses > 0 ? Math.round((e.amount / totalExpenses) * 10000) / 100 : 0,
  }))

  // 5. Gastos por dependente
  const dependentExpenses = await db
    .select({
      dependentId: transactions.dependentId,
      dependentName: dependents.name,
      amount: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .innerJoin(dependents, eq(transactions.dependentId, dependents.id))
    .where(sql`${fullCond} AND ${transactions.dependentId} IS NOT NULL`)
    .groupBy(transactions.dependentId, dependents.name)

  const expensesByDependent: ExpenseByDependent[] = dependentExpenses.map((row) => ({
    dependentId: row.dependentId!,
    dependentName: row.dependentName,
    amount: Number(row.amount),
  }))

  // 6. Gastos por forma de pagamento
  const paymentMethodExpenses = await db
    .select({
      paymentMethod: transactions.paymentMethod,
      amount: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
      count: sql<string>`COUNT(*)`,
    })
    .from(transactions)
    .where(fullCond)
    .groupBy(transactions.paymentMethod)

  const expensesByPaymentMethod: ExpenseByPaymentMethod[] = paymentMethodExpenses.map((row) => ({
    paymentMethod: row.paymentMethod,
    amount: Number(row.amount),
    count: Number(row.count),
  }))

  return {
    month,
    totalExpenses,
    totalUserExpenses,
    incomeAmount,
    transactionIncome,
    totalIncome,
    balance,
    expensesByCategory,
    expensesByDependent,
    expensesByPaymentMethod,
  }
}
